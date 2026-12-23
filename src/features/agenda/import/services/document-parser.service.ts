import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as XLSX from 'xlsx';
import { RawExtractedScheduleItem } from '../dto/schedule-import.dto';

// Dynamic require for pdf-parse (handles both CJS default & function export cleanly)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParseModule = require('pdf-parse');

interface PdfTextToken {
  text: string;
  x: number;
  y: number;
  width: number;
  page: number;
}

@Injectable()
export class DocumentParserService {
  private readonly logger = new Logger(DocumentParserService.name);

  private static readonly DAY_PATTERNS: Array<{ regex: RegExp; day: string }> = [
    { regex: /\b(lundi|lun\.?|monday|mon\.?)\b/i, day: 'LUNDI' },
    { regex: /\b(mardi|mar\.?|tuesday|tue\.?)\b/i, day: 'MARDI' },
    { regex: /\b(mercredi|mer\.?|wednesday|wed\.?)\b/i, day: 'MERCREDI' },
    { regex: /\b(jeudi|jeu\.?|thursday|thu\.?)\b/i, day: 'JEUDI' },
    { regex: /\b(vendredi|ven\.?|friday|fri\.?)\b/i, day: 'VENDREDI' },
    { regex: /\b(samedi|sam\.?|saturday|sat\.?)\b/i, day: 'SAMEDI' },
    { regex: /\b(dimanche|dim\.?|sunday|sun\.?)\b/i, day: 'DIMANCHE' },
  ];

  constructor(private readonly configService: ConfigService) {}

  detectFileType(fileName: string, mimeType?: string): 'PDF' | 'XLSX' | 'XLS' | 'CSV' {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'PDF';
    if (lower.endsWith('.xlsx')) return 'XLSX';
    if (lower.endsWith('.xls')) return 'XLS';
    if (lower.endsWith('.csv') || mimeType === 'text/csv') return 'CSV';
    throw new BadRequestException(
      'Format de fichier non supporté. Formats acceptés : PDF, Excel (.xlsx, .xls) et CSV.',
    );
  }

  /**
   * Extrait le texte brut et les lignes tabulaires, puis lance l'analyse hybride
   * (IA Gemini si GEMINI_API_KEY est configurée, sinon parser déterministe intelligent).
   */
  async parseDocument(
    buffer: Buffer,
    fileName: string,
    fileType: 'PDF' | 'XLSX' | 'XLS' | 'CSV',
  ): Promise<{
    engine: 'GEMINI_HYBRID' | 'DETERMINISTIC';
    items: RawExtractedScheduleItem[];
    rawPreview: string;
  }> {
    let rawText = '';
    let tabularRows: string[][] = [];
    let pdfTokens: PdfTextToken[] = [];

    if (fileType === 'CSV') {
      rawText = buffer.toString('utf8');
      tabularRows = this.parseCsvRows(rawText);
    } else if (fileType === 'XLSX' || fileType === 'XLS') {
      const workbook = XLSX.read(buffer, { type: 'buffer' });
      const lines: string[] = [];
      for (const sheetName of workbook.SheetNames) {
        const sheet = workbook.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<any[]>(sheet, {
          header: 1,
          defval: '',
          raw: false,
        });
        for (const r of rows) {
          const cleanRow = r.map((c) => String(c ?? '').trim());
          if (cleanRow.some((c) => c.length > 0)) {
            tabularRows.push(cleanRow);
            lines.push(cleanRow.join(' | '));
          }
        }
      }
      rawText = lines.join('\n');
    } else if (fileType === 'PDF') {
      const extracted = await this.extractPdfTextAndTokens(buffer, fileName);
      rawText = extracted.rawText;
      pdfTokens = extracted.tokens;
    }

    const geminiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();

    if (!rawText.trim() && tabularRows.length === 0 && !(fileType === 'PDF' && geminiKey)) {
      throw new BadRequestException(
        'Le document semble vide ou illisible (si c\'est un PDF scanné en image, configurez GEMINI_API_KEY ou utilisez un PDF texte, Excel ou CSV).',
      );
    }

    // 1. Essayer l'extraction IA Gemini si GEMINI_API_KEY est configurée
    //    (Pour les PDF, on envoie le binaire PDF directement en multimodal pour lire les grilles 2D et cellules vides !)
    if (geminiKey) {
      try {
        const aiItems = await this.extractWithGemini(
          geminiKey,
          rawText,
          fileName,
          fileType === 'PDF' ? buffer : undefined,
        );
        if (aiItems.length > 0) {
          return {
            engine: 'GEMINI_HYBRID',
            items: aiItems,
            rawPreview: rawText.slice(0, 800),
          };
        }
      } catch (err) {
        this.logger.warn(
          `Gemini extraction indisponible, bascule sur parser déterministe : ${(err as Error).message}`,
        );
      }
    }

    // 2. Parser déterministe universel :
    //    a) Pour PDF : tenter d'abord la reconstruction de grille 2D par coordonnées (X, Y)
    //       (gère les emplois du temps universitaires avec colonnes datées et cellules vides !)
    if (fileType === 'PDF' && pdfTokens.length > 0) {
      const gridItems = this.parsePdfCoordinateGrid(pdfTokens);
      if (gridItems.length > 0) {
        this.logger.log(
          `PDF 2D coordinate grid extracted ${gridItems.length} item(s) from ${fileName}`,
        );
        return {
          engine: 'DETERMINISTIC',
          items: gridItems,
          rawPreview: rawText.slice(0, 800),
        };
      }
    }

    //    b) CSV/Excel structuré + texte libre PDF
    const deterministicItems =
      tabularRows.length >= 2
        ? this.parseStructuredTable(tabularRows)
        : this.parseFreeTextLines(rawText);

    const finalItems =
      deterministicItems.length > 0
        ? deterministicItems
        : this.parseFreeTextLines(rawText);

    return {
      engine: 'DETERMINISTIC',
      items: finalItems,
      rawPreview: rawText.slice(0, 800),
    };
  }

  /**
   * Extrait à la fois le texte brut ET les coordonnées (x, y) de chaque fragment de texte PDF.
   */
  private async extractPdfTextAndTokens(
    buffer: Buffer,
    fileName: string,
  ): Promise<{ rawText: string; tokens: PdfTextToken[] }> {
    const tokens: PdfTextToken[] = [];
    let rawText = '';
    let pageCounter = 0;

    try {
      const pdfFn =
        typeof pdfParseModule === 'function'
          ? pdfParseModule
          : pdfParseModule.default;

      if (typeof pdfFn === 'function') {
        const parsed = await pdfFn(buffer, {
          pagerender: async (pageData: any) => {
            pageCounter++;
            const currentPage = pageCounter;
            const textContent = await pageData.getTextContent({
              normalizeWhitespace: false,
              disableCombineTextItems: false,
            });
            const pageLines: string[] = [];
            let lastY: number | null = null;
            let currentLine = '';

            for (const item of textContent.items ?? []) {
              const str = String(item.str ?? '').replace(/\uFFFD/g, '-');
              const trimmed = str.trim();
              const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
              const x = Number(tx[4] ?? 0);
              const y = Number(tx[5] ?? 0);
              const width = Number(item.width ?? 0);

              if (trimmed.length > 0) {
                tokens.push({ text: trimmed, x, y, width, page: currentPage });
              }

              if (lastY !== null && Math.abs(y - lastY) > 4) {
                if (currentLine.trim()) pageLines.push(currentLine.trim());
                currentLine = str;
              } else {
                currentLine += (currentLine && str && !currentLine.endsWith(' ') ? ' ' : '') + str;
              }
              lastY = y;
            }
            if (currentLine.trim()) pageLines.push(currentLine.trim());
            return pageLines.join('\n');
          },
        });
        rawText = parsed?.text || '';
      } else if (pdfParseModule.PDFParse) {
        const parser = new pdfParseModule.PDFParse({ data: buffer });
        const parsed = await parser.getText();
        rawText = parsed?.text || '';
      }
    } catch (err) {
      this.logger.warn(`PDF parse warning for ${fileName}: ${(err as Error).message}`);
      rawText = buffer.toString('utf8');
    }

    return { rawText, tokens };
  }

  /**
   * Reconstruit une grille 2D d'emploi du temps PDF à partir des coordonnées (X, Y)
   * afin de préserver les cellules vides et l'alignement exact jour/date × créneau horaire.
   * Exemple : emploi du temps universitaire (IFRI / UAC) avec Lundi..Samedi en colonnes et 8h-13h, 14h-18h en lignes.
   */
  private parsePdfCoordinateGrid(tokens: PdfTextToken[]): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const pages = Array.from(new Set(tokens.map((t) => t.page))).sort((a, b) => a - b);

    for (const pageNum of pages) {
      const pageTokens = tokens.filter((t) => t.page === pageNum);

      // 1. Trouver les en-têtes de jours (Lundi..Dimanche) sur la même bande horizontale
      const dayCandidates = pageTokens
        .map((t) => ({ token: t, day: this.extractDayOfWeek(t.text) }))
        .filter((c): c is { token: PdfTextToken; day: string } => c.day !== null);

      if (dayCandidates.length < 2) continue;

      // Grouper les candidats par bande Y (±25pt) et garder la bande avec le plus de jours distincts
      let bestHeaderGroup: Array<{ token: PdfTextToken; day: string }> = [];
      for (const anchor of dayCandidates) {
        const group = dayCandidates.filter(
          (c) => Math.abs(c.token.y - anchor.token.y) <= 25,
        );
        const distinctDays = new Set(group.map((g) => g.day));
        const bestDistinct = new Set(bestHeaderGroup.map((g) => g.day));
        if (distinctDays.size > bestDistinct.size) {
          bestHeaderGroup = group;
        }
      }

      if (new Set(bestHeaderGroup.map((g) => g.day)).size < 2) continue;

      // Dédupliquer par jour et trier de gauche à droite par X
      const colMap = new Map<string, PdfTextToken>();
      for (const g of bestHeaderGroup) {
        if (!colMap.has(g.day)) colMap.set(g.day, g.token);
      }
      const sortedDayCols = Array.from(colMap.entries())
        .map(([day, token]) => ({
          day,
          centerX: token.x + token.width / 2,
          headerY: token.y,
          date: this.extractExplicitDate(token.text) as string | null,
          minX: 0,
          maxX: 0,
        }))
        .sort((a, b) => a.centerX - b.centerX);

      // Calculer les bornes X de chaque colonne (milieux entre colonnes voisines)
      const avgColWidth =
        sortedDayCols.length >= 2
          ? (sortedDayCols[sortedDayCols.length - 1].centerX -
              sortedDayCols[0].centerX) /
            (sortedDayCols.length - 1)
          : 110;

      for (let i = 0; i < sortedDayCols.length; i++) {
        sortedDayCols[i].minX =
          i === 0
            ? sortedDayCols[0].centerX - avgColWidth / 2
            : (sortedDayCols[i - 1].centerX + sortedDayCols[i].centerX) / 2;
        sortedDayCols[i].maxX =
          i === sortedDayCols.length - 1
            ? sortedDayCols[i].centerX + avgColWidth / 2
            : (sortedDayCols[i].centerX + sortedDayCols[i + 1].centerX) / 2;
      }

      const headerTopY = Math.max(...sortedDayCols.map((c) => c.headerY));
      let headerBottomY = Math.min(...sortedDayCols.map((c) => c.headerY)) - 12;

      // Associer les dates (ex: 23/11/2026) situées juste sous le nom du jour dans l'en-tête
      for (const col of sortedDayCols) {
        if (col.date) continue;
        const dateTok = pageTokens.find((t) => {
          const cx = t.x + t.width / 2;
          return (
            cx >= col.minX &&
            cx <= col.maxX &&
            t.y < col.headerY + 6 &&
            t.y >= col.headerY - 32 &&
            this.extractExplicitDate(t.text) !== null
          );
        });
        if (dateTok) {
          col.date = this.extractExplicitDate(dateTok.text);
          if (dateTok.y - 6 < headerBottomY) headerBottomY = dateTok.y - 6;
        }
      }

      // 2. Trouver les lignes de créneaux horaires dans la colonne de gauche (x < firstCol.minX)
      const firstColMinX = sortedDayCols[0].minX;
      const leftTokens = pageTokens
        .filter((t) => t.x < firstColMinX && t.y < headerBottomY)
        .sort((a, b) => b.y - a.y || a.x - b.x);

      // Regrouper les tokens de la colonne horaire situés sur la même ligne (±8pt)
      const leftLines: Array<{ text: string; y: number }> = [];
      for (const lt of leftTokens) {
        const existing = leftLines.find((l) => Math.abs(l.y - lt.y) <= 8);
        if (existing) {
          existing.text = `${existing.text} ${lt.text}`.trim();
        } else {
          leftLines.push({ text: lt.text, y: lt.y });
        }
      }

      const timeRows = leftLines
        .map((l) => ({
          y: l.y,
          range: this.extractTimeRange(l.text),
          raw: l.text,
        }))
        .filter(
          (r): r is { y: number; range: { start: string; end: string }; raw: string } =>
            r.range !== null,
        )
        .sort((a, b) => b.y - a.y); // Du haut vers le bas de la page

      if (timeRows.length === 0) continue;

      // Détecter la borne basse du tableau (ex: note de pied "*Cet emploi du temps", "Le Chef du Service")
      const footerToken = pageTokens
        .filter(
          (t) =>
            t.y < timeRows[timeRows.length - 1].y - 10 &&
            /(\*cet emploi du temps|le chef du service|abomey-calavi|susceptible de modifications|signature)/i.test(
              t.text,
            ),
        )
        .sort((a, b) => b.y - a.y)[0];

      const tableBottomY = footerToken ? footerToken.y + 8 : 0;

      // Calculer les bandes verticales [minY, maxY] de chaque ligne horaire
      const rowBands = timeRows.map((row, idx) => {
        const maxY =
          idx === 0
            ? headerBottomY
            : (timeRows[idx - 1].y + row.y) / 2;
        const minY =
          idx === timeRows.length - 1
            ? tableBottomY
            : (row.y + timeRows[idx + 1].y) / 2;
        return { ...row, minY, maxY };
      });

      // 3. Assigner chaque token de contenu à sa cellule exacte (rowBand, dayCol)
      for (const band of rowBands) {
        for (const col of sortedDayCols) {
          const cellTokens = pageTokens
            .filter((t) => {
              const cx = t.x + t.width / 2;
              return (
                cx >= col.minX &&
                cx < col.maxX &&
                t.y <= band.maxY &&
                t.y >= band.minY &&
                t.y < headerTopY - 15
              );
            })
            .sort((a, b) => {
              if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
              return a.x - b.x;
            });

          if (cellTokens.length === 0) continue;

          // Reconstruire les lignes de la cellule
          const cellLines: string[] = [];
          let lineY = cellTokens[0].y;
          let buf = '';
          for (const ct of cellTokens) {
            if (Math.abs(ct.y - lineY) > 4) {
              if (buf.trim()) cellLines.push(buf.trim());
              buf = ct.text;
              lineY = ct.y;
            } else {
              buf += (buf ? ' ' : '') + ct.text;
            }
          }
          if (buf.trim()) cellLines.push(buf.trim());

          const fullCellText = cellLines.join(' ').replace(/\s+/g, ' ').trim();
          if (fullCellText.length < 3) continue;

          const parsedCell = this.parseUniversityCellContent(cellLines, fullCellText);
          if (!parsedCell.title || parsedCell.title.length < 2) continue;

          const cellTime = this.extractTimeRange(fullCellText) ?? band.range;

          items.push({
            title: parsedCell.title,
            description: parsedCell.description,
            location: parsedCell.location,
            dayOfWeek: col.day,
            date: col.date,
            startTime: cellTime.start,
            endTime: cellTime.end,
            isAllDay: false,
            category: this.inferCategory(parsedCell.title),
            recurrenceFrequency: col.date ? 'NONE' : 'WEEKLY',
            warnings: [],
          });
        }
      }
    }

    return items;
  }

  /**
   * Sépare intelligemment le contenu d'une cellule d'emploi du temps universitaire :
   * filières (ex: "GL, SI, IA, SIRI"), titre du cours, salle ("(salle Module 4)"),
   * volume horaire ("(4h/ 25h)") et enseignant ("Dr Nelson SAHO").
   */
  private parseUniversityCellContent(
    lines: string[],
    fullText: string,
  ): { title: string; location: string | null; description: string | null } {
    const locationMatch = fullText.match(
      /\(([^)]*(?:salle|amphi|labo|module|en ligne|bureau|campus)[^)]*)\)/i,
    );
    const location = locationMatch
      ? locationMatch[1].trim()
      : this.extractLocation(fullText);

    const volumeMatch = fullText.match(/\(\s*\d+\s*h\s*\/\s*\d+\s*h\s*\)/i);
    const volume = volumeMatch ? volumeMatch[0].trim() : null;

    const metaParts: string[] = [];
    const titleLines: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Ligne de codes de filières (ex: "GL, SI, IA, SIRI" ou "GL, SI, SIRI")
      if (/^[A-Z0-9]{2,6}(\s*[,\/&]\s*[A-Z0-9]{2,6})+$/.test(line)) {
        metaParts.push(`Filières : ${line}`);
        continue;
      }

      // Ligne d'enseignant (ex: "Dr Nelson SAHO", "Prof. ...", "M. ...")
      if (/^(Dr\.?|Pr\.?|Prof\.?|M\.|Mme|Mlle)\s+/i.test(line)) {
        metaParts.push(line);
        continue;
      }

      // Nettoyer les blocs parenthésés (volume horaire & salle)
      const cleaned = line
        .replace(/\(\s*\d+\s*h\s*\/\s*\d+\s*h\s*\)/gi, '')
        .replace(/\([^)]*(?:salle|amphi|labo|module|en ligne|bureau|campus)[^)]*\)/gi, '')
        .replace(/\b(?:salle|amphi)\s+[a-z0-9\s]+$/gi, '')
        .replace(/^\(|\)$/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      // Ignorer les fragments résiduels de salle multi-lignes (ex: "Module 4)", "1 ou Module 4)", "Module et en ligne)")
      if (
        !cleaned ||
        /^(salle|module|\d+\s*ou\s*module|en ligne|et en ligne)/i.test(cleaned) ||
        /^\(?4h|^\(?2h|^\(?3h/i.test(cleaned)
      ) {
        continue;
      }

      titleLines.push(cleaned);
    }

    if (volume) metaParts.push(volume);

    const title = titleLines
      .join(' ')
      .replace(/-\s+/g, '-')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      title: title || fullText.slice(0, 80),
      location,
      description: metaParts.length > 0 ? metaParts.join(' • ') : null,
    };
  }

  /**
   * Extraction intelligente via Google Gemini REST API (multimodal PDF Vision + texte)
   */
  private async extractWithGemini(
    apiKey: string,
    rawText: string,
    fileName: string,
    pdfBuffer?: Buffer,
  ): Promise<RawExtractedScheduleItem[]> {
    const truncated = rawText.slice(0, 14000);
    const prompt = `Tu es un moteur d'extraction universel de planning (emploi du temps universitaire en tableau/grille, planning de travail, programme de formation, calendrier de rendez-vous ou programme personnel).
Analyse le document "${fileName}" et extrais TOUS les événements / activités / cours / réunions au format JSON strict.
RÈGLES CRITIQUES POUR LES TABLEAUX / GRILLES D'EMPLOI DU TEMPS :
1. Respecte STRICTEMENT l'alignement visuel des colonnes : les cellules vides sont vides ! Ne décale JAMAIS un cours vers une colonne vide à gauche.
2. Si les colonnes indiquent des jours avec des dates précises (ex: "Lundi 23/11/2026", "Mercredi 25/11/2026"), renseigne à la fois "dayOfWeek" et la date exacte "date" au format YYYY-MM-DD, et mets "recurrenceFrequency": "NONE".
3. Associe à chaque cellule l'horaire exact de sa ligne (ex: "8h - 13h" -> startTime "08:00", endTime "13:00").
4. Mets le nom clair du cours/activité dans "title", la salle/lieu dans "location", et les filières / enseignant / volume horaire dans "description".
5. Ignore les en-têtes administratifs, numéros de note et signatures de pied de page.

Réponds UNIQUEMENT avec un tableau JSON valide (sans markdown, sans texte autour).
Chaque objet du tableau doit suivre exactement ce schéma :
{
  "title": "Nom de l'activité / cours / réunion",
  "description": "Filières, enseignant, volume horaire ou détails si présents, sinon null",
  "location": "Salle, amphi, bureau, lieu ou lien si présent, sinon null",
  "dayOfWeek": "LUNDI | MARDI | MERCREDI | JEUDI | VENDREDI | SAMEDI | DIMANCHE | null",
  "date": "YYYY-MM-DD si une date précise est mentionnée, sinon null",
  "startTime": "HH:mm (24h) ou null",
  "endTime": "HH:mm (24h) ou null",
  "isAllDay": false,
  "category": "MEETING | WORK | PERSONAL | HEALTH | FINANCE | OTHER",
  "recurrenceFrequency": "WEEKLY si planning hebdomadaire sans dates précises, sinon NONE",
  "warnings": ["Liste d'éventuelles informations manquantes ou ambiguës"]
}${pdfBuffer ? '' : `\n\nContenu du document :\n${truncated}`}`;

    const parts: any[] = [];
    if (pdfBuffer) {
      parts.push({
        inlineData: {
          mimeType: 'application/pdf',
          data: pdfBuffer.toString('base64'),
        },
      });
    }
    parts.push({ text: prompt });

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }

    const json = (await res.json()) as any;
    const text: string =
      json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const cleaned = text
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x) => x && typeof x.title === 'string' && x.title.trim());
  }

  private parseCsvRows(content: string): string[][] {
    const lines = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) return [];

    const first = lines[0];
    const sep =
      (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0)
        ? ';'
        : ',';

    return lines.map((line) =>
      line.split(sep).map((cell) => cell.replace(/^"|"$/g, '').trim()),
    );
  }

  /**
   * Parse les tableaux structurés (CSV / Excel) avec détection automatique des colonnes
   * (Jour/Date, Activité/Titre, Horaire/Début/Fin, Lieu/Salle, Catégorie).
   */
  private parseStructuredTable(rows: string[][]): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const header = rows[0].map((h) => h.toLowerCase());

    const dayCol = header.findIndex((h) =>
      /(jour|date|day|semaine)/i.test(h),
    );
    const titleCol = header.findIndex((h) =>
      /(activit|titre|cours|matier|sujet|event|title|tache|module|libell)/i.test(h),
    );
    const timeCol = header.findIndex((h) =>
      /(horaire|heure|creneau|time|plage)/i.test(h),
    );
    const startCol = header.findIndex((h) => /(debut|début|start)/i.test(h));
    const endCol = header.findIndex((h) => /(fin|end)/i.test(h));
    const locCol = header.findIndex((h) =>
      /(lieu|salle|amphi|location|place|bureau)/i.test(h),
    );
    const descCol = header.findIndex((h) =>
      /(desc|note|prof|enseignant|intervenant|detail)/i.test(h),
    );

    // Cas 1 : Tableau en colonnes classiques (Jour | Activité | Horaire | Lieu)
    const hasNamedHeader = dayCol !== -1 || titleCol !== -1 || timeCol !== -1;
    if (hasNamedHeader) {
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const joined = row.join(' ');
        const rawDay = dayCol >= 0 ? row[dayCol] : joined;
        const rawTitle =
          titleCol >= 0
            ? row[titleCol]
            : row.find(
                (c, idx) =>
                  idx !== dayCol &&
                  idx !== timeCol &&
                  idx !== startCol &&
                  idx !== endCol &&
                  idx !== locCol &&
                  c.length > 1,
              ) ?? '';

        if (!rawTitle || rawTitle.length < 2) continue;

        const timeSource =
          startCol >= 0 && endCol >= 0
            ? `${row[startCol] ?? ''} - ${row[endCol] ?? ''}`
            : timeCol >= 0
              ? row[timeCol] ?? ''
              : joined;

        const range = this.extractTimeRange(timeSource);
        const dayOfWeek = this.extractDayOfWeek(rawDay) ?? this.extractDayOfWeek(joined);
        const explicitDate = this.extractExplicitDate(rawDay) ?? this.extractExplicitDate(joined);

        items.push({
          title: rawTitle,
          description: descCol >= 0 && row[descCol] ? row[descCol] : null,
          location: locCol >= 0 && row[locCol] ? row[locCol] : null,
          dayOfWeek,
          date: explicitDate,
          startTime: range?.start ?? null,
          endTime: range?.end ?? null,
          isAllDay: !range,
          category: this.inferCategory(rawTitle),
          recurrenceFrequency: explicitDate ? 'NONE' : 'WEEKLY',
          warnings: !range ? ['Horaire non détecté automatiquement'] : [],
        });
      }
      return items;
    }

    // Cas 2 : Grille d'emploi du temps (en-tête = jours Lundi..Samedi, 1ère colonne = horaires)
    const dayColumns = new Map<number, string>();
    for (let c = 0; c < rows[0].length; c++) {
      const detected = this.extractDayOfWeek(rows[0][c]);
      if (detected) dayColumns.set(c, detected);
    }

    if (dayColumns.size >= 2) {
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        const rowTime = this.extractTimeRange(row[0] ?? '');
        for (const [colIdx, dayName] of dayColumns.entries()) {
          const cell = (row[colIdx] ?? '').trim();
          if (!cell || cell === '-' || cell.length < 2) continue;
          const cellTime = this.extractTimeRange(cell) ?? rowTime;
          const cleanTitle = this.stripTimeFromTitle(cell);
          items.push({
            title: cleanTitle || cell,
            location: this.extractLocation(cell),
            dayOfWeek: dayName,
            date: null,
            startTime: cellTime?.start ?? null,
            endTime: cellTime?.end ?? null,
            isAllDay: !cellTime,
            category: this.inferCategory(cell),
            recurrenceFrequency: 'WEEKLY',
            warnings: !cellTime ? ['Horaire manquant sur cette ligne'] : [],
          });
        }
      }
      return items;
    }

    return [];
  }

  /**
   * Parse un texte libre (PDF ou lignes non structurées)
   */
  private parseFreeTextLines(rawText: string): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => l.length >= 3);

    let currentDay: string | null = null;
    let currentDate: string | null = null;

    for (const line of lines) {
      const foundDay = this.extractDayOfWeek(line);
      const foundDate = this.extractExplicitDate(line);
      const range = this.extractTimeRange(line);

      // Ligne d'en-tête de jour uniquement (ex: "Lundi" ou "Mardi 15/12/2026")
      if ((foundDay || foundDate) && !range && line.length <= 32) {
        if (foundDay) currentDay = foundDay;
        if (foundDate) currentDate = foundDate;
        continue;
      }

      if (range || foundDay || foundDate) {
        if (foundDay) currentDay = foundDay;
        if (foundDate) currentDate = foundDate;

        const cleanTitle = this.cleanExtractedTitle(line);
        if (cleanTitle.length < 2) continue;

        items.push({
          title: cleanTitle,
          location: this.extractLocation(line),
          dayOfWeek: foundDay ?? currentDay,
          date: foundDate ?? currentDate,
          startTime: range?.start ?? null,
          endTime: range?.end ?? null,
          isAllDay: !range,
          category: this.inferCategory(cleanTitle),
          recurrenceFrequency: foundDate || currentDate ? 'NONE' : 'WEEKLY',
          warnings: [
            ...(!range ? ['Horaire non précisé'] : []),
            ...(!foundDay && !currentDay && !foundDate && !currentDate
              ? ['Jour/date non détecté (planifié par défaut)']
              : []),
          ],
        });
      }
    }

    return items;
  }

  private extractDayOfWeek(text: string): string | null {
    for (const entry of DocumentParserService.DAY_PATTERNS) {
      if (entry.regex.test(text)) return entry.day;
    }
    return null;
  }

  private extractExplicitDate(text: string): string | null {
    // ISO YYYY-MM-DD
    const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

    // FR DD/MM/YYYY or DD-MM-YYYY
    const fr = text.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})\b/);
    if (fr) {
      const dd = fr[1].padStart(2, '0');
      const mm = fr[2].padStart(2, '0');
      return `${fr[3]}-${mm}-${dd}`;
    }
    return null;
  }

  private extractTimeRange(
    text: string,
  ): { start: string; end: string } | null {
    // Ex: 08h-12h, 08h30 - 12h00, 08:00-10:30, 8h à 11h30
    const m = text.match(
      /\b(\d{1,2})\s*[hH:]\s*(\d{2})?\s*(?:-|–|—|à|a|to|\/)\s*(\d{1,2})\s*[hH:]\s*(\d{2})?\b/,
    );
    if (m) {
      const sh = Math.min(23, parseInt(m[1], 10)).toString().padStart(2, '0');
      const sm = (m[2] ?? '00').padStart(2, '0');
      const eh = Math.min(23, parseInt(m[3], 10)).toString().padStart(2, '0');
      const em = (m[4] ?? '00').padStart(2, '0');
      return { start: `${sh}:${sm}`, end: `${eh}:${em}` };
    }

    // Heure unique ex: 09h30 ou 14:00 -> +1h par défaut
    const single = text.match(/\b(\d{1,2})\s*[hH:]\s*(\d{2})\b/);
    if (single) {
      const h = Math.min(23, parseInt(single[1], 10));
      const min = single[2].padStart(2, '0');
      const endH = Math.min(23, h + 1);
      return {
        start: `${h.toString().padStart(2, '0')}:${min}`,
        end: `${endH.toString().padStart(2, '0')}:${min}`,
      };
    }

    return null;
  }

  private extractLocation(text: string): string | null {
    const m = text.match(
      /\b(salle\s+[a-z0-9\-]+|amphi\s+[a-z0-9\-]+|labo\s+[a-z0-9\-]+|bureau\s+[a-z0-9\-]+|campus\s+[a-z0-9\-]+|en ligne|zoom|meet)\b/i,
    );
    return m ? m[0].trim() : null;
  }

  private stripTimeFromTitle(text: string): string {
    return text
      .replace(
        /\b\d{1,2}\s*[hH:]\s*\d{0,2}\s*(?:-|–|—|à|a|to|\/)\s*\d{1,2}\s*[hH:]\s*\d{0,2}\b/g,
        '',
      )
      .replace(/\s+/g, ' ')
      .trim();
  }

  private cleanExtractedTitle(line: string): string {
    let cleaned = this.stripTimeFromTitle(line);
    for (const d of DocumentParserService.DAY_PATTERNS) {
      cleaned = cleaned.replace(d.regex, '');
    }
    cleaned = cleaned
      .replace(/\b20\d{2}-\d{2}-\d{2}\b/g, '')
      .replace(/\b\d{1,2}[\/\-]\d{1,2}[\/\-]20\d{2}\b/g, '')
      .replace(/^[\s|:\-–—•]+|[\s|:\-–—•]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned;
  }

  private inferCategory(title: string): string {
    const t = title.toLowerCase();
    if (/(réunion|reunion|meeting|rdv|entretien|call|client)/i.test(t)) {
      return 'MEETING';
    }
    if (/(sport|gym|médecin|medecin|santé|sante|dentiste|clinique)/i.test(t)) {
      return 'HEALTH';
    }
    if (/(banque|facture|loyer|paiement|budget|impôt|comptab)/i.test(t)) {
      return 'FINANCE';
    }
    if (
      /(cours|tp|td|examen|machine learning|base de données|travail|bureau|projet|formation|stage|atelier|introduction|blockchain|interface|internet des objets|réseau|logiciel|algorithme|sécurité|système|math|anglais)/i.test(
        t,
      )
    ) {
      return 'WORK';
    }
    return 'PERSONAL';
  }
}

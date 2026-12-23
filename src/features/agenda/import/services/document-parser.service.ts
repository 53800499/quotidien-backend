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

  private static readonly FRENCH_MONTHS: Record<string, number> = {
    janvier: 1,
    janv: 1,
    fevrier: 2,
    février: 2,
    fev: 2,
    fév: 2,
    mars: 3,
    avril: 4,
    avr: 4,
    mai: 5,
    juin: 6,
    juillet: 7,
    juil: 7,
    aout: 8,
    août: 8,
    septembre: 9,
    sept: 9,
    octobre: 10,
    oct: 10,
    novembre: 11,
    nov: 11,
    decembre: 12,
    décembre: 12,
    dec: 12,
    déc: 12,
  };

  private static readonly DAY_TO_OFFSET: Record<string, number> = {
    LUNDI: 0,
    MARDI: 1,
    MERCREDI: 2,
    JEUDI: 3,
    VENDREDI: 4,
    SAMEDI: 5,
    DIMANCHE: 6,
  };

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
    //       (gère les grilles classiques Jours×Horaires ET transposées Horaires×Jours, cellules fusionnées, empilées et côte à côte)
    if (fileType === 'PDF' && pdfTokens.length > 0) {
      const gridItems = this.parsePdfCoordinateGrid(pdfTokens, rawText);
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

      const transposedItems = this.parsePdfTransposedGrid(pdfTokens, rawText);
      if (transposedItems.length > 0) {
        this.logger.log(
          `PDF transposed 2D grid extracted ${transposedItems.length} item(s) from ${fileName}`,
        );
        return {
          engine: 'DETERMINISTIC',
          items: transposedItems,
          rawPreview: rawText.slice(0, 800),
        };
      }
    }

    //    b) CSV/Excel structuré + texte libre PDF
    const deterministicItems =
      tabularRows.length >= 2
        ? this.parseStructuredTable(tabularRows, rawText)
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
   * afin de préserver les cellules vides, les cellules fusionnées sur plusieurs heures (rowspan),
   * les sous-colonnes côte à côte (ex: Vendredi après-midi), et l'alignement exact jour/date × créneau horaire.
   */
  private parsePdfCoordinateGrid(
    tokens: PdfTextToken[],
    rawText = '',
  ): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const pages = Array.from(new Set(tokens.map((t) => t.page))).sort((a, b) => a - b);
    const weekMondayDate = this.extractWeekStartDateFromText(rawText);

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
      let headerBottomY = Math.min(...sortedDayCols.map((c) => c.headerY)) - 10;

      // Associer les dates situées juste sous le nom du jour dans l'en-tête, ou via "SEMAINE DU DD AU DD MOIS YYYY"
      for (const col of sortedDayCols) {
        if (!col.date) {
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

        if (!col.date && weekMondayDate) {
          const offset = DocumentParserService.DAY_TO_OFFSET[col.day];
          if (offset !== undefined) {
            const d = new Date(weekMondayDate);
            d.setDate(d.getDate() + offset);
            col.date = this.formatIsoDate(d);
          }
        }
      }

      // 2. Trouver les lignes de créneaux horaires dans la colonne de gauche (x < firstCol.minX)
      const firstColMinX = sortedDayCols[0].minX;
      const leftTokens = pageTokens
        .filter((t) => t.x < firstColMinX && t.y < headerBottomY)
        .sort((a, b) => b.y - a.y || a.x - b.x);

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
        .sort((a, b) => b.y - a.y); // Du haut vers le bas

      if (timeRows.length === 0) continue;

      // Détecter la borne basse du tableau (pieds de page administratifs)
      const footerToken = pageTokens
        .filter(
          (t) =>
            t.y < timeRows[timeRows.length - 1].y - 6 &&
            /(nota\s*:|\*?\s*cet emploi du temps|le chef du service|le coordonateur|important\s*:|abomey-calavi|susceptible de|signature)/i.test(
              t.text,
            ),
        )
        .sort((a, b) => b.y - a.y)[0];

      const tableBottomY = footerToken ? footerToken.y + 8 : 0;

      // Détecter une éventuelle ligne "PAUSE" au milieu de la grille
      const pauseToken = pageTokens.find(
        (t) =>
          /^pause$/i.test(t.text.trim()) &&
          t.x >= firstColMinX &&
          t.y < headerBottomY &&
          t.y > tableBottomY,
      );

      // Construire les bandes horaires :
      // - Si grille fine (>= 5 lignes horaires, ex: 8h-9h, 9h-10h... + PAUSE) : regrouper en blocs Matin / Après-midi
      // - Sinon (ex: 2 lignes 8h-13h, 14h-18h) : 1 bande par ligne horaire
      let rowBands: Array<{
        range: { start: string; end: string };
        minY: number;
        maxY: number;
      }> = [];

      if (timeRows.length >= 5) {
        if (pauseToken) {
          const morningRows = timeRows.filter((r) => r.y > pauseToken.y + 10);
          const afternoonRows = timeRows.filter((r) => r.y < pauseToken.y - 10);

          if (morningRows.length > 0) {
            rowBands.push({
              range: {
                start: morningRows[0].range.start,
                end: morningRows[morningRows.length - 1].range.end,
              },
              maxY: headerBottomY,
              minY: pauseToken.y + 8,
            });
          }
          if (afternoonRows.length > 0) {
            rowBands.push({
              range: {
                start: afternoonRows[0].range.start,
                end: afternoonRows[afternoonRows.length - 1].range.end,
              },
              maxY: pauseToken.y - 8,
              minY: tableBottomY,
            });
          }
        } else {
          // Pas de mot "PAUSE" explicite : séparer sur le trou de midi (12h-14h)
          const morningRows = timeRows.filter((r) => r.range.start < '13:00');
          const afternoonRows = timeRows.filter((r) => r.range.start >= '13:00');
          if (morningRows.length > 0 && afternoonRows.length > 0) {
            const midY =
              (morningRows[morningRows.length - 1].y + afternoonRows[0].y) / 2;
            rowBands.push({
              range: {
                start: morningRows[0].range.start,
                end: morningRows[morningRows.length - 1].range.end,
              },
              maxY: headerBottomY,
              minY: midY,
            });
            rowBands.push({
              range: {
                start: afternoonRows[0].range.start,
                end: afternoonRows[afternoonRows.length - 1].range.end,
              },
              maxY: midY,
              minY: tableBottomY,
            });
          }
        }
      }

      if (rowBands.length === 0) {
        rowBands = timeRows.map((row, idx) => {
          const maxY =
            idx === 0 ? headerBottomY : (timeRows[idx - 1].y + row.y) / 2;
          const minY =
            idx === timeRows.length - 1
              ? tableBottomY
              : (row.y + timeRows[idx + 1].y) / 2;
          return { range: row.range, minY, maxY };
        });
      }

      // 3. Assigner chaque token à sa cellule exacte (rowBand, dayCol)
      //    + détection des sous-colonnes côte à côte (ex: Vendredi après-midi : 2 cours en parallèle)
      for (const band of rowBands) {
        for (const col of sortedDayCols) {
          const rawCellTokens = pageTokens.filter((t) => {
            const cx = t.x + t.width / 2;
            return (
              cx >= col.minX &&
              cx < col.maxX &&
              t.y <= band.maxY &&
              t.y >= band.minY &&
              t.y < headerTopY - 12 &&
              !/^pause$/i.test(t.text.trim())
            );
          });

          if (rawCellTokens.length === 0) continue;

          // Détecter si la cellule contient 2 sous-colonnes côte à côte (ex: Vendredi après-midi)
          const sideBySideGroups = this.splitSideBySideSubCells(
            rawCellTokens,
            col.minX,
            col.maxX,
          );

          for (const hGroup of sideBySideGroups) {
            // Détecter si un bloc (ex: Matin 8h-12h) contient 2+ cours empilés verticalement (ex: 8h-10h puis 10h-12h)
            const verticalClusters = this.splitVerticallyStackedCells(hGroup);
            const hasMultipleVertical = verticalClusters.length > 1;

            for (const clusterTokens of verticalClusters) {
              const sorted = [...clusterTokens].sort((a, b) => {
                if (Math.abs(b.y - a.y) > 4) return b.y - a.y;
                return a.x - b.x;
              });

              const cellLines: string[] = [];
              let lineY = sorted[0].y;
              let buf = '';
              for (const ct of sorted) {
                if (Math.abs(ct.y - lineY) > 4) {
                  if (buf.trim()) cellLines.push(buf.trim());
                  buf = ct.text;
                  lineY = ct.y;
                } else {
                  buf += (buf ? ' ' : '') + ct.text;
                }
              }
              if (buf.trim()) cellLines.push(buf.trim());

              const fullCellText = cellLines
                .join(' ')
                .replace(/\s+/g, ' ')
                .trim();
              if (
                fullCellText.length < 3 ||
                this.isNonEventPlaceholder(fullCellText)
              ) {
                continue;
              }

              const parsedCell = this.parseUniversityCellContent(
                cellLines,
                fullCellText,
              );
              if (
                !parsedCell.title ||
                parsedCell.title.length < 2 ||
                this.isNonEventPlaceholder(parsedCell.title)
              ) {
                continue;
              }

              // Si plusieurs cours empilés verticalement dans un même bloc, déduire le sous-créneau exact via timeRows
              const inferredSubRange = hasMultipleVertical
                ? this.inferTimeRangeFromYBounds(clusterTokens, timeRows)
                : null;
              const cellTime =
                this.extractTimeRange(fullCellText) ??
                inferredSubRange ??
                band.range;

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
      }
    }

    return items;
  }

  /**
   * Gère les grilles PDF transposées : Horaires en COLONNES en haut (ex: 8h-10h | 10h-12h | 14h-16h)
   * et Jours en LIGNES à gauche (Lundi, Mardi, Mercredi...).
   */
  private parsePdfTransposedGrid(
    tokens: PdfTextToken[],
    rawText = '',
  ): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const pages = Array.from(new Set(tokens.map((t) => t.page))).sort((a, b) => a - b);
    const weekMondayDate = this.extractWeekStartDateFromText(rawText);

    for (const pageNum of pages) {
      const pageTokens = tokens.filter((t) => t.page === pageNum);

      // 1. Trouver les en-têtes d'horaires sur une même ligne horizontale en haut
      const timeCandidates = pageTokens
        .map((t) => ({ token: t, range: this.extractTimeRange(t.text) }))
        .filter(
          (c): c is { token: PdfTextToken; range: { start: string; end: string } } =>
            c.range !== null,
        );

      if (timeCandidates.length < 2) continue;

      let bestTimeRow: typeof timeCandidates = [];
      for (const anchor of timeCandidates) {
        const group = timeCandidates.filter(
          (c) => Math.abs(c.token.y - anchor.token.y) <= 20,
        );
        if (group.length > bestTimeRow.length) bestTimeRow = group;
      }
      if (bestTimeRow.length < 2) continue;

      const sortedTimeCols = [...bestTimeRow]
        .map((g) => ({
          range: g.range,
          centerX: g.token.x + g.token.width / 2,
          headerY: g.token.y,
          minX: 0,
          maxX: 0,
        }))
        .sort((a, b) => a.centerX - b.centerX);

      const avgW =
        (sortedTimeCols[sortedTimeCols.length - 1].centerX -
          sortedTimeCols[0].centerX) /
        Math.max(1, sortedTimeCols.length - 1);

      for (let i = 0; i < sortedTimeCols.length; i++) {
        sortedTimeCols[i].minX =
          i === 0
            ? sortedTimeCols[0].centerX - avgW / 2
            : (sortedTimeCols[i - 1].centerX + sortedTimeCols[i].centerX) / 2;
        sortedTimeCols[i].maxX =
          i === sortedTimeCols.length - 1
            ? sortedTimeCols[i].centerX + avgW / 2
            : (sortedTimeCols[i].centerX + sortedTimeCols[i + 1].centerX) / 2;
      }

      const headerBottomY =
        Math.min(...sortedTimeCols.map((c) => c.headerY)) - 10;
      const firstColMinX = sortedTimeCols[0].minX;

      // 2. Trouver les lignes de jours à gauche (x < firstColMinX)
      const dayRows = pageTokens
        .filter((t) => t.x < firstColMinX && t.y < headerBottomY)
        .map((t) => ({
          token: t,
          day: this.extractDayOfWeek(t.text),
          date: this.extractExplicitDate(t.text),
        }))
        .filter(
          (d): d is { token: PdfTextToken; day: string; date: string | null } =>
            d.day !== null,
        )
        .sort((a, b) => b.token.y - a.token.y);

      if (dayRows.length < 2) continue;

      const footerToken = pageTokens
        .filter(
          (t) =>
            t.y < dayRows[dayRows.length - 1].token.y - 6 &&
            /(nota\s*:|\*?\s*cet emploi du temps|le chef du service|le coordonateur|important\s*:|signature)/i.test(
              t.text,
            ),
        )
        .sort((a, b) => b.y - a.y)[0];
      const tableBottomY = footerToken ? footerToken.y + 8 : 0;

      for (let r = 0; r < dayRows.length; r++) {
        const row = dayRows[r];
        const maxY =
          r === 0
            ? headerBottomY
            : (dayRows[r - 1].token.y + row.token.y) / 2;
        const minY =
          r === dayRows.length - 1
            ? tableBottomY
            : (row.token.y + dayRows[r + 1].token.y) / 2;

        let rowDate = row.date;
        if (!rowDate) {
          const nearbyDate = pageTokens.find(
            (t) =>
              t.x < firstColMinX &&
              t.y <= maxY &&
              t.y >= minY &&
              this.extractExplicitDate(t.text) !== null,
          );
          if (nearbyDate) rowDate = this.extractExplicitDate(nearbyDate.text);
        }
        if (!rowDate && weekMondayDate) {
          const offset = DocumentParserService.DAY_TO_OFFSET[row.day];
          if (offset !== undefined) {
            const d = new Date(weekMondayDate);
            d.setDate(d.getDate() + offset);
            rowDate = this.formatIsoDate(d);
          }
        }

        for (const tCol of sortedTimeCols) {
          const cellTokens = pageTokens
            .filter((t) => {
              const cx = t.x + t.width / 2;
              return (
                cx >= tCol.minX &&
                cx < tCol.maxX &&
                t.y <= maxY &&
                t.y >= minY &&
                !/^pause$/i.test(t.text.trim())
              );
            })
            .sort((a, b) =>
              Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x,
            );

          if (cellTokens.length === 0) continue;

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

          const fullText = cellLines.join(' ').replace(/\s+/g, ' ').trim();
          if (fullText.length < 3 || this.isNonEventPlaceholder(fullText)) {
            continue;
          }

          const parsedCell = this.parseUniversityCellContent(
            cellLines,
            fullText,
          );
          if (
            !parsedCell.title ||
            parsedCell.title.length < 2 ||
            this.isNonEventPlaceholder(parsedCell.title)
          ) {
            continue;
          }

          const cellTime = this.extractTimeRange(fullText) ?? tCol.range;
          items.push({
            title: parsedCell.title,
            description: parsedCell.description,
            location: parsedCell.location,
            dayOfWeek: row.day,
            date: rowDate,
            startTime: cellTime.start,
            endTime: cellTime.end,
            isAllDay: false,
            category: this.inferCategory(parsedCell.title),
            recurrenceFrequency: rowDate ? 'NONE' : 'WEEKLY',
            warnings: [],
          });
        }
      }
    }

    return items;
  }

  /**
   * Sépare plusieurs cours empilés verticalement dans un même bloc (ex: 8h-10h puis 10h-12h)
   * lorsqu'un grand espace vertical (> 28pt) ou une ligne d'enseignant suivie d'un nouveau cours est détecté.
   */
  private splitVerticallyStackedCells(
    tokens: PdfTextToken[],
  ): PdfTextToken[][] {
    if (tokens.length < 3) return [tokens];

    const sorted = [...tokens].sort((a, b) =>
      Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x,
    );

    // Grouper en lignes visuelles
    const visualLines: Array<{ y: number; text: string; tokens: PdfTextToken[] }> = [];
    for (const tok of sorted) {
      const last = visualLines[visualLines.length - 1];
      if (last && Math.abs(last.y - tok.y) <= 4.5) {
        last.tokens.push(tok);
        last.text = `${last.text} ${tok.text}`.trim();
      } else {
        visualLines.push({ y: tok.y, text: tok.text, tokens: [tok] });
      }
    }

    if (visualLines.length < 2) return [tokens];

    const clusters: PdfTextToken[][] = [];
    let currentCluster: PdfTextToken[] = [...visualLines[0].tokens];

    for (let i = 1; i < visualLines.length; i++) {
      const prev = visualLines[i - 1];
      const curr = visualLines[i];
      const yGap = prev.y - curr.y;
      const prevWasTeacher = /^(Dr\.?|Pr\.?|Prof\.?|M\.|Mme|Mlle)\s+/i.test(
        prev.text.trim(),
      );

      if (yGap > 28 || (prevWasTeacher && yGap > 10)) {
        clusters.push(currentCluster);
        currentCluster = [...curr.tokens];
      } else {
        currentCluster.push(...curr.tokens);
      }
    }
    if (currentCluster.length > 0) clusters.push(currentCluster);

    return clusters;
  }

  /**
   * Déduit le créneau horaire exact d'un sous-bloc vertical en le projetant sur les lignes horaires de gauche.
   */
  private inferTimeRangeFromYBounds(
    clusterTokens: PdfTextToken[],
    timeRows: Array<{ y: number; range: { start: string; end: string } }>,
  ): { start: string; end: string } | null {
    if (clusterTokens.length === 0 || timeRows.length === 0) return null;
    const topY = Math.max(...clusterTokens.map((t) => t.y));
    const bottomY = Math.min(...clusterTokens.map((t) => t.y));

    const nearestRow = (targetY: number) =>
      timeRows.reduce((best, r) =>
        Math.abs(r.y - targetY) < Math.abs(best.y - targetY) ? r : best,
      );

    const startRow = nearestRow(topY);
    const endRow = nearestRow(bottomY);
    return {
      start: startRow.range.start,
      end: endRow.range.end >= startRow.range.start
        ? endRow.range.end
        : startRow.range.end,
    };
  }

  /**
   * Détecte si une cellule de journée contient 2 cours placés côte à côte dans la même colonne
   * (ex: Vendredi après-midi : "Introduction à la cryptographie" à gauche | "Python/R" à droite).
   */
  private splitSideBySideSubCells(
    tokens: PdfTextToken[],
    colMinX: number,
    colMaxX: number,
  ): PdfTextToken[][] {
    const colWidth = colMaxX - colMinX;
    if (tokens.length < 4 || colWidth < 90) return [tokens];

    const midX = (colMinX + colMaxX) / 2;
    const leftTokens = tokens.filter((t) => t.x + t.width <= midX + 8);
    const rightTokens = tokens.filter((t) => t.x >= midX - 8);

    // Si les deux moitiés ont chacune plusieurs lignes et qu'aucun token ne traverse le centre
    const crossingTokens = tokens.filter(
      (t) => t.x < midX - 8 && t.x + t.width > midX + 8,
    );
    if (
      crossingTokens.length === 0 &&
      leftTokens.length >= 2 &&
      rightTokens.length >= 2
    ) {
      return [leftTokens, rightTokens];
    }

    return [tokens];
  }

  private isNonEventPlaceholder(text: string): boolean {
    return /^([àa]\s*programmer|pause|libre|n[ée]ant|f[ée]ri[ée]|aucun|vide|\-+)$/i.test(
      text.trim(),
    );
  }

  /**
   * Extrait la date du lundi de la semaine depuis un en-tête de document
   * ex: "SEMAINE DU 02 AU 06 FEVRIER 2026" -> Date(2026, 1, 2)
   */
  private extractWeekStartDateFromText(text: string): Date | null {
    const m = text.match(
      /semaine\s+du\s+(\d{1,2})\s+(?:([a-zàâéèêëîïôùûüç]+)\s+)?au\s+\d{1,2}\s+([a-zàâéèêëîïôùûüç]+)\s+(20\d{2})/i,
    );
    if (m) {
      const day = parseInt(m[1], 10);
      const monthRaw = (m[2] || m[3]).toLowerCase().replace(/\.$/, '');
      const month = DocumentParserService.FRENCH_MONTHS[monthRaw];
      const year = parseInt(m[4], 10);
      if (month && day >= 1 && day <= 31) {
        return new Date(year, month - 1, day);
      }
    }
    return null;
  }

  private formatIsoDate(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * Sépare intelligemment le contenu d'une cellule d'emploi du temps universitaire :
   * filières (ex: "GL, SI, IA, SIRI"), titre du cours, salle ("(Salle G ZONE Master, SI)"),
   * volume horaire ("(4h/20h)") et enseignant ("Dr. John AOGA").
   * Gère proprement les parenthèses réparties sur plusieurs lignes !
   */
  private parseUniversityCellContent(
    lines: string[],
    fullText: string,
  ): { title: string; location: string | null; description: string | null } {
    const normalizedFull = fullText.replace(/\s+/g, ' ').trim();

    const locationMatch = normalizedFull.match(
      /\(([^)]*(?:salle|amphi|labo|module|zone|en ligne|bureau|campus)[^)]*)\)/i,
    );
    const location = locationMatch
      ? locationMatch[1].trim()
      : this.extractLocation(normalizedFull);

    const volumeMatch = normalizedFull.match(/\(\s*\d+\s*h\s*\/\s*\d+\s*h\s*\)/i);
    const volume = volumeMatch ? volumeMatch[0].trim() : null;

    const metaParts: string[] = [];
    const bodyLines: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      // Ligne de codes de filières seuls (ex: "GL, SI, IA, SIRI")
      if (/^[A-Z0-9]{2,6}(\s*[,\/&]\s*[A-Z0-9]{2,6})+$/.test(line)) {
        metaParts.push(`Filières : ${line}`);
        continue;
      }

      // Ligne d'enseignant (ex: "Dr. John AOGA", "Prof. Guy DEGLA", "M. Arsène LAWANI")
      if (/^(Dr\.?|Pr\.?|Prof\.?|M\.|Mme|Mlle)\s+/i.test(line)) {
        metaParts.push(line);
        continue;
      }

      bodyLines.push(line);
    }

    if (volume) metaParts.push(volume);

    // Joindre les lignes de corps AVANT de retirer les parenthèses multi-lignes (salle & volume)
    const joinedBody = bodyLines
      .join(' ')
      .replace(/\(\s*\d+\s*h\s*\/\s*\d+\s*h\s*\)/gi, '')
      .replace(
        /\([^)]*(?:salle|amphi|labo|module|zone|en ligne|bureau|campus)[^)]*\)/gi,
        '',
      )
      .replace(/-\s+/g, '-')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      title: joinedBody || normalizedFull.slice(0, 80),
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
1. Respecte STRICTEMENT l'alignement visuel des colonnes et des cellules fusionnées (rowspan/colspan) : les cellules vides ou grisées sont vides ! Ne décale JAMAIS un cours vers une colonne vide.
2. Si une cellule s'étend verticalement sur plusieurs lignes horaires (ex: de 8h00 à 12h00 ou de 14h00 à 19h00), utilise l'heure de début de la première ligne couverte et l'heure de fin de la dernière ligne couverte !
3. Si une colonne de journée est divisée horizontalement en 2 sous-colonnes côte à côte (ex: Vendredi après-midi avec 2 cours différents en parallèle), crée DEUX événements distincts pour ce créneau.
4. Si les colonnes indiquent des dates précises OU si le titre mentionne la semaine (ex: "SEMAINE DU 02 AU 06 FEVRIER 2026"), calcule la date exacte "date" (YYYY-MM-DD) de chaque jour (Lundi..Samedi) et mets "recurrenceFrequency": "NONE".
5. Ignore les lignes/cellules non-événements : "PAUSE", "A PROGRAMMER", en-têtes administratifs, notes ("Nota : ...") et signatures de pied de page.
6. Mets le nom clair du cours/activité dans "title", la salle/lieu dans "location", et les filières / enseignant / volume horaire dans "description".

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

    const models = ['gemini-2.0-flash', 'gemini-2.5-flash'];
    let lastError: Error | null = null;
    for (const model of models) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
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
        lastError = new Error(`Gemini (${model}) HTTP ${res.status}`);
        continue;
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
      return parsed.filter(
        (x) =>
          x &&
          typeof x.title === 'string' &&
          x.title.trim() &&
          !this.isNonEventPlaceholder(x.title),
      );
    }

    throw lastError ?? new Error('Gemini unavailable');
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
   * Parse les tableaux structurés (CSV / Excel) avec détection automatique de la ligne d'en-tête
   * (même s'il y a des lignes de titre en haut) et support des 3 dispositions :
   * 1. Liste en colonnes (Jour | Activité | Horaire | Lieu)
   * 2. Grille Jours en colonnes × Horaires en lignes
   * 3. Grille transposée Horaires en colonnes × Jours en lignes
   */
  private parseStructuredTable(
    rows: string[][],
    rawText = '',
  ): RawExtractedScheduleItem[] {
    const items: RawExtractedScheduleItem[] = [];
    const weekMondayDate = this.extractWeekStartDateFromText(rawText);

    // Trouver la vraie ligne d'en-tête parmi les 8 premières lignes
    let headerIdx = 0;
    for (let i = 0; i < Math.min(8, rows.length); i++) {
      const joined = rows[i].join(' ').toLowerCase();
      const dayMatches = rows[i].filter((c) => this.extractDayOfWeek(c) !== null).length;
      const timeMatches = rows[i].filter((c) => this.extractTimeRange(c) !== null).length;
      if (
        dayMatches >= 2 ||
        timeMatches >= 2 ||
        /(activit|titre|cours|horaire|heure|jour)/i.test(joined)
      ) {
        headerIdx = i;
        break;
      }
    }

    const header = rows[headerIdx].map((h) => h.toLowerCase());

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

    // Cas 1 : Grille d'emploi du temps (en-tête = jours Lundi..Samedi, 1ère colonne = horaires)
    const dayColumns = new Map<number, { day: string; date: string | null }>();
    for (let c = 0; c < rows[headerIdx].length; c++) {
      const detected = this.extractDayOfWeek(rows[headerIdx][c]);
      if (detected) {
        let explicitDate = this.extractExplicitDate(rows[headerIdx][c]);
        if (!explicitDate && weekMondayDate) {
          const offset = DocumentParserService.DAY_TO_OFFSET[detected];
          if (offset !== undefined) {
            const d = new Date(weekMondayDate);
            d.setDate(d.getDate() + offset);
            explicitDate = this.formatIsoDate(d);
          }
        }
        dayColumns.set(c, { day: detected, date: explicitDate });
      }
    }

    if (dayColumns.size >= 2) {
      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        const rowTime = this.extractTimeRange(row[0] ?? '');
        for (const [colIdx, colMeta] of dayColumns.entries()) {
          const cell = (row[colIdx] ?? '').trim();
          if (!cell || cell.length < 2 || this.isNonEventPlaceholder(cell)) {
            continue;
          }
          const cellTime = this.extractTimeRange(cell) ?? rowTime;
          const parsedCell = this.parseUniversityCellContent(
            cell.split(/\r?\n/),
            cell,
          );
          const cleanTitle =
            this.stripTimeFromTitle(parsedCell.title) || parsedCell.title;
          if (!cleanTitle || this.isNonEventPlaceholder(cleanTitle)) continue;

          items.push({
            title: cleanTitle,
            description: parsedCell.description,
            location: parsedCell.location,
            dayOfWeek: colMeta.day,
            date: colMeta.date,
            startTime: cellTime?.start ?? null,
            endTime: cellTime?.end ?? null,
            isAllDay: !cellTime,
            category: this.inferCategory(cleanTitle),
            recurrenceFrequency: colMeta.date ? 'NONE' : 'WEEKLY',
            warnings: !cellTime ? ['Horaire manquant sur cette ligne'] : [],
          });
        }
      }
      return items;
    }

    // Cas 2 : Grille transposée (en-tête = créneaux horaires, 1ère colonne = jours)
    const timeColumns = new Map<number, { start: string; end: string }>();
    for (let c = 0; c < rows[headerIdx].length; c++) {
      const tr = this.extractTimeRange(rows[headerIdx][c]);
      if (tr) timeColumns.set(c, tr);
    }
    if (timeColumns.size >= 2) {
      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        const rowDay = this.extractDayOfWeek(row[0] ?? '');
        if (!rowDay) continue;
        let rowDate = this.extractExplicitDate(row[0] ?? '');
        if (!rowDate && weekMondayDate) {
          const offset = DocumentParserService.DAY_TO_OFFSET[rowDay];
          if (offset !== undefined) {
            const d = new Date(weekMondayDate);
            d.setDate(d.getDate() + offset);
            rowDate = this.formatIsoDate(d);
          }
        }
        for (const [colIdx, tr] of timeColumns.entries()) {
          const cell = (row[colIdx] ?? '').trim();
          if (!cell || cell.length < 2 || this.isNonEventPlaceholder(cell)) {
            continue;
          }
          const parsedCell = this.parseUniversityCellContent(
            cell.split(/\r?\n/),
            cell,
          );
          if (!parsedCell.title || this.isNonEventPlaceholder(parsedCell.title)) {
            continue;
          }
          items.push({
            title: parsedCell.title,
            description: parsedCell.description,
            location: parsedCell.location,
            dayOfWeek: rowDay,
            date: rowDate,
            startTime: tr.start,
            endTime: tr.end,
            isAllDay: false,
            category: this.inferCategory(parsedCell.title),
            recurrenceFrequency: rowDate ? 'NONE' : 'WEEKLY',
            warnings: [],
          });
        }
      }
      return items;
    }

    // Cas 3 : Tableau en colonnes classiques (Jour | Activité | Horaire | Lieu)
    const hasNamedHeader = dayCol !== -1 || titleCol !== -1 || timeCol !== -1;
    if (hasNamedHeader) {
      for (let i = headerIdx + 1; i < rows.length; i++) {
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

        if (!rawTitle || rawTitle.length < 2 || this.isNonEventPlaceholder(rawTitle)) {
          continue;
        }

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

    // FR DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY ou DD/MM/YY
    const fr = text.match(/\b(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](20\d{2}|\d{2})\b/);
    if (fr) {
      const dd = fr[1].padStart(2, '0');
      const mm = fr[2].padStart(2, '0');
      const yyyy = fr[3].length === 2 ? `20${fr[3]}` : fr[3];
      return `${yyyy}-${mm}-${dd}`;
    }

    // Texte français ex: "20 Novembre 2026", "02 février 2026"
    const frText = text.match(
      /\b(\d{1,2})\s+([a-zàâéèêëîïôùûüç]{3,12})\.?\s+(20\d{2})\b/i,
    );
    if (frText) {
      const month =
        DocumentParserService.FRENCH_MONTHS[frText[2].toLowerCase()];
      if (month) {
        const dd = frText[1].padStart(2, '0');
        const mm = String(month).padStart(2, '0');
        return `${frText[3]}-${mm}-${dd}`;
      }
    }
    return null;
  }

  private extractTimeRange(
    text: string,
  ): { start: string; end: string } | null {
    // Ex: 08h-12h, 08h30 - 12h00, 08:00-10:30, 8h à 11h30, 08.30 - 11.30
    const m = text.match(
      /\b(\d{1,2})\s*[hH:\.]\s*(\d{2})?\s*(?:-|–|—|à|a|au|to|\/)\s*(\d{1,2})\s*[hH:\.]\s*(\d{2})?\b/,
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

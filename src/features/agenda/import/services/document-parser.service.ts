import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as XLSX from 'xlsx';
import { RawExtractedScheduleItem } from '../dto/schedule-import.dto';

// Dynamic require for pdf-parse (handles both CJS default & function export cleanly)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParseModule = require('pdf-parse');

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
      try {
        const pdfFn =
          typeof pdfParseModule === 'function'
            ? pdfParseModule
            : pdfParseModule.default;
        if (typeof pdfFn === 'function') {
          const parsed = await pdfFn(buffer);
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
    }

    if (!rawText.trim() && tabularRows.length === 0) {
      throw new BadRequestException(
        'Le document semble vide ou illisible (si c\'est un PDF scanné en image, utilisez un PDF texte, Excel ou CSV).',
      );
    }

    // 1. Essayer l'extraction IA Gemini si GEMINI_API_KEY est configurée
    const geminiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    if (geminiKey) {
      try {
        const aiItems = await this.extractWithGemini(geminiKey, rawText, fileName);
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

    // 2. Parser déterministe universel (CSV/Excel structuré + texte libre PDF)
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
   * Extraction intelligente via Google Gemini REST API (sans dépendance SDK supplémentaire)
   */
  private async extractWithGemini(
    apiKey: string,
    rawText: string,
    fileName: string,
  ): Promise<RawExtractedScheduleItem[]> {
    const truncated = rawText.slice(0, 14000);
    const prompt = `Tu es un moteur d'extraction universel de planning (emploi du temps universitaire, planning de travail, programme de formation, calendrier de rendez-vous ou programme personnel).
Analyse le contenu suivant issu du fichier "${fileName}" et extrais TOUS les événements / activités / cours / réunions au format JSON strict.
Réponds UNIQUEMENT avec un tableau JSON valide (sans markdown, sans texte autour).
Chaque objet du tableau doit suivre exactement ce schéma :
{
  "title": "Nom de l'activité / cours / réunion",
  "description": "Détails ou enseignant/intervenant si présents, sinon null",
  "location": "Salle, amphi, bureau, lieu ou lien si présent, sinon null",
  "dayOfWeek": "LUNDI | MARDI | MERCREDI | JEUDI | VENDREDI | SAMEDI | DIMANCHE | null",
  "date": "YYYY-MM-DD si une date précise est mentionnée, sinon null",
  "startTime": "HH:mm (24h) ou null",
  "endTime": "HH:mm (24h) ou null",
  "isAllDay": false,
  "category": "MEETING | WORK | PERSONAL | HEALTH | FINANCE | OTHER",
  "recurrenceFrequency": "WEEKLY si emploi du temps hebdomadaire récurrent, sinon NONE",
  "warnings": ["Liste d'éventuelles informations manquantes ou ambiguës"]
}

Contenu du document :
${truncated}`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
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
      /(cours|tp|td|examen|machine learning|base de données|travail|bureau|projet|formation|stage|atelier)/i.test(
        t,
      )
    ) {
      return 'WORK';
    }
    return 'PERSONAL';
  }
}

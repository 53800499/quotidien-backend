import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentParserService } from './document-parser.service';

describe('DocumentParserService (Universal Schedule Importer)', () => {
  const mockConfig = {
    get: jest.fn().mockReturnValue(undefined), // Force deterministic parser (no Gemini call)
  } as unknown as ConfigService;

  const service = new DocumentParserService(mockConfig);

  it('détecte correctement les formats supportés (PDF, XLSX, XLS, CSV)', () => {
    expect(service.detectFileType('planning.pdf')).toBe('PDF');
    expect(service.detectFileType('horaire.XLSX')).toBe('XLSX');
    expect(service.detectFileType('ancien.xls')).toBe('XLS');
    expect(service.detectFileType('programme.csv')).toBe('CSV');
  });

  it('rejette les formats non supportés avec BadRequestException', () => {
    expect(() => service.detectFileType('virus.exe')).toThrow(BadRequestException);
    expect(() => service.detectFileType('notes.docx')).toThrow(BadRequestException);
  });

  it('extrait de façon déterministe un emploi du temps CSV structuré', async () => {
    const csvContent = [
      'Jour;Activite;Horaire;Lieu',
      'Lundi;Machine Learning;08h00-12h00;Salle A1',
      'Mardi;Travail;08h30-17h00;Bureau',
      'Mercredi;Base de donnees;14h00-18h00;Amphi B',
    ].join('\n');

    const result = await service.parseDocument(
      Buffer.from(csvContent, 'utf-8'),
      'emploi_du_temps.csv',
      'CSV',
    );

    expect(result.engine).toBe('DETERMINISTIC');
    expect(result.items.length).toBeGreaterThanOrEqual(3);

    const titles = result.items.map((i) => i.title.toLowerCase()).join(' | ');
    expect(titles).toContain('machine learning');
    expect(titles).toContain('base de donnees');
  });
});

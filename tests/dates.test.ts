import { describe, expect, it } from 'vitest';
import { addDays, localNow, monthsBetween } from '../server/lib/dates';

describe('datas do agendador', () => {
  it('converte para o fuso do casal (não UTC)', () => {
    // 02:30 UTC de 01/03 = 23:30 de 28/02 em São Paulo (UTC−3)
    expect(localNow('America/Sao_Paulo', new Date('2026-03-01T02:30:00Z'))).toEqual({ date: '2026-02-28', hour: 23 });
  });

  it('soma dias atravessando meses e anos', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('conta meses completos para o mêsversário', () => {
    expect(monthsBetween('2025-01-15', '2025-02-15')).toBe(1);
    expect(monthsBetween('2025-01-15', '2025-02-14')).toBe(0);
    expect(monthsBetween('2024-06-10', '2026-06-10')).toBe(24);
  });
});

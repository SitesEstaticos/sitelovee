/**
 * Política de segurança de conteúdo (CSP) — fonte única usada pelo helmet (servidor Node)
 * e pelo build da Vercel (headers das páginas estáticas servidas pela CDN).
 */
export const CSP_DIRECTIVES: Record<string, string[]> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
  // res.cloudinary.com também aqui: o service worker baixa as fotos via fetch() para o
  // cache offline, e dentro do SW isso é regido por connect-src (não por img-src).
  'connect-src': ["'self'", 'https://api.cloudinary.com', 'https://res.cloudinary.com'],
  'font-src': ["'self'", 'data:'],
  'worker-src': ["'self'", 'blob:'],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'frame-ancestors': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
};

export function cspHeader(opts: { upgradeInsecure: boolean }): string {
  const parts = Object.entries(CSP_DIRECTIVES).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (opts.upgradeInsecure) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

/** Headers de segurança comuns (além da CSP). */
export const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
};

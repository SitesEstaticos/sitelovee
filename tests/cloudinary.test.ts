import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createUploadSignature, photoVariants, publicIdFromUrl, signParams, variant, verifyUploadedAsset, type CloudinaryCreds } from '../server/services/cloudinary';

const creds: CloudinaryCreds = { cloudName: 'demo', apiKey: '123456', apiSecret: 'segredo-do-cloudinary', folder: 'site-romantico/fotos' };
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');

describe('assinatura de upload', () => {
  it('segue o algoritmo do Cloudinary (params ordenados + secret, SHA-1)', () => {
    expect(signParams({ timestamp: 1700000000, folder: 'a/b' }, 'S')).toBe(sha1('folder=a/b&timestamp=1700000000S'));
  });

  it('assina folder, timestamp e formatos permitidos — sem expor o secret', () => {
    const sig = createUploadSignature(creds, 1_700_000_000_000);
    expect(sig.uploadUrl).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    expect(sig.params).toMatchObject({ folder: creds.folder, timestamp: '1700000000', api_key: '123456' });
    expect(sig.params.allowed_formats).toContain('jpg');
    expect(JSON.stringify(sig)).not.toContain(creds.apiSecret);
    const { api_key: _k, signature, ...signed } = sig.params;
    expect(signature).toBe(signParams(signed, creds.apiSecret));
  });
});

describe('verificação do asset enviado', () => {
  const asset = (over = {}) => {
    const a = { public_id: 'site-romantico/fotos/abc123', version: 1712345678, width: 100, height: 100, bytes: 1000, format: 'webp', ...over };
    return { ...a, signature: sha1(`public_id=${a.public_id}&version=${a.version}${creds.apiSecret}`), ...over };
  };

  it('aceita resposta genuína do Cloudinary', () => {
    expect(verifyUploadedAsset(asset(), creds)).toBe(true);
  });

  it('rejeita assinatura forjada', () => {
    expect(verifyUploadedAsset(asset({ signature: 'f'.repeat(40) }), creds)).toBe(false);
  });

  it('rejeita asset fora da pasta do site', () => {
    const a = { public_id: 'outra-pasta/abc', version: 1 };
    expect(verifyUploadedAsset({ ...asset(), ...a, signature: sha1(`public_id=${a.public_id}&version=1${creds.apiSecret}`) }, creds)).toBe(false);
  });

  it('rejeita troca de versão mantendo a assinatura', () => {
    const a = asset();
    expect(verifyUploadedAsset({ ...a, version: a.version + 1 }, creds)).toBe(false);
  });
});

describe('URLs', () => {
  const url = 'https://res.cloudinary.com/demo/image/upload/v1712345678/site-romantico/fotos/abc123.jpg';

  it('insere transformações nas URLs do Cloudinary', () => {
    expect(variant(url, 'w_100')).toBe('https://res.cloudinary.com/demo/image/upload/w_100/v1712345678/site-romantico/fotos/abc123.jpg');
    expect(photoVariants(url).thumb).toContain('/upload/c_fill,g_auto,w_480,h_480,f_auto,q_auto/');
  });

  it('não altera URLs de outros domínios', () => {
    expect(variant('https://exemplo.com/a.jpg', 'w_100')).toBe('https://exemplo.com/a.jpg');
  });

  it('extrai public_id de URLs antigas (v1)', () => {
    expect(publicIdFromUrl(url, 'demo')).toBe('site-romantico/fotos/abc123');
    expect(publicIdFromUrl('https://res.cloudinary.com/demo/image/upload/abc.png', 'demo')).toBe('abc');
    expect(publicIdFromUrl(url, 'outro-cloud')).toBeNull();
  });
});

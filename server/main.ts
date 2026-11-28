// Entrada de PRODUÇÃO (dist/server.js). Define o modo antes de carregar o resto.
process.env.NODE_ENV ??= 'production';

const { startServer } = await import('./index');
await startServer({ dev: false });

export {};

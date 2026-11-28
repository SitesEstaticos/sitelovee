// Entrada de DESENVOLVIMENTO (npm run dev): API + Vite com HMR na mesma porta.
process.env.NODE_ENV = 'development';

const { startServer } = await import('./index');
await startServer({ dev: true });

export {};

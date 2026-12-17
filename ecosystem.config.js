module.exports = {
  apps: [
    {
      name: 'ofertas-do-gp',
      script: 'server.js',
      instances: 1, // manter 1: o minerador e o banco SQLite não devem rodar em paralelo
      autorestart: true,
      watch: false,
      max_memory_restart: '2G', // a lista de ofertas em memória usa de 700 MB a 1 GB: com 500M o PM2 religava o site sem parar
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
    },
  ],
};

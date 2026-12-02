module.exports = {
  apps: [
    {
      name: 'tender-one',
      script: './node_modules/.bin/tsx',
      args: 'server.ts',
      cwd: '/var/www/agroTec',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '750M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
    },
  ],
};

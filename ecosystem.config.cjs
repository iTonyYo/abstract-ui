module.exports = {
  apps: [
    {
      name: 'abstract-ui',
      script: 'bun',
      args: 'run scripts/serve.ts',
      env: {
        PORT: '8080',
      },
    },
  ],
};

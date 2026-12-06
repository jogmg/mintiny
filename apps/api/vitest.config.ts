import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests import modules that eagerly validate the environment. Supply a
    // placeholder MongoDB URI so unit tests stay hermetic in CI, where no
    // local `.env` exists. Tests never open a connection with this value.
    env: {
      MONGODB_URI: 'mongodb://127.0.0.1:27017/mintiny-test',
    },
  },
});

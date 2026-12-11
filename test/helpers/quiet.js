// Imported first by the tests: the integration loggers stay silent (their
// level is read when the modules load).
process.env.LOG_LEVEL ??= 'silent';

// OpenTelemetry tracing for the cluster. Loaded before server.js through
// NODE_OPTIONS="--import ./instrumentation.js", which the staging overlay sets.
// The tests and a local run do not set it, so they run without any of this.
//
// Everything else comes from OTEL_* variables in the overlay: where to send
// (OTEL_EXPORTER_OTLP_ENDPOINT), the service name, and which instrumentations
// to load (OTEL_NODE_ENABLED_INSTRUMENTATIONS=http,express,pg).
import { register } from 'node:module';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';

// The app is ESM. Without this loader hook, `import express` and `import pg`
// bypass the patching and no spans appear for routes or queries.
register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

const sdk = new NodeSDK({
  instrumentations: getNodeAutoInstrumentations({
    // The readiness probe hits /healthz every 10 seconds on every pod. Each hit
    // would be its own trace and bury the real requests.
    '@opentelemetry/instrumentation-http': {
      ignoreIncomingRequestHook: (req) => req.url === '/healthz',
    },
    // /healthz runs `select 1`. With its HTTP span ignored, that query would
    // start a trace of its own. Only record queries that belong to a request.
    '@opentelemetry/instrumentation-pg': {
      requireParentSpan: true,
    },
  }),
});

sdk.start();

// Spans are batched and sent every few seconds. Without this, a pod stopped
// by a rollout drops the last batch. Node has no SIGTERM handler of its own
// here, so once a listener exists we have to exit ourselves.
process.once('SIGTERM', () => {
  sdk.shutdown().finally(() => process.exit(0));
});

// `server-only` throws unless resolved under React's "react-server" condition.
// Integration tests exercise the same server modules from plain Node, so the
// import is aliased to this no-op. Production builds still get the real guard.
export {};

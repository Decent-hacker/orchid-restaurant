import type { NextConfig } from "next";

/** Protective headers are not set here. worker.ts puts them on every reply, from lib/server/security.ts. */
const config: NextConfig = {};

export default config;

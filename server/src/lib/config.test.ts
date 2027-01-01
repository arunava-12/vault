import { describe, expect, it } from "vitest";
import { validateProductionConfig } from "./config";

const validEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:password@localhost:5432/vault",
  FRONTEND_URL: "https://vault.example.com",
  TELEGRAM_API_ID: "123456",
  TELEGRAM_API_HASH: "12345678901234567890123456789012",
  TELEGRAM_SESSION_KEY: Buffer.alloc(32).toString("base64"),
  PORT: "4000",
});

describe("Production configuration validation", () => {
  it("accepts a valid production configuration", () => {
    expect(() => validateProductionConfig(validEnv())).not.toThrow();
  });

  it("skips production validation in development", () => {
    expect(() =>
      validateProductionConfig({ NODE_ENV: "development" }),
    ).not.toThrow();
  });

  it("rejects missing required variables", () => {
    const env = validEnv();
    delete env.TELEGRAM_SESSION_KEY;

    expect(() => validateProductionConfig(env)).toThrow(
      "Missing required production environment variables",
    );
  });

  it("rejects frontend URLs containing paths or query parameters", () => {
    const env = validEnv();
    env.FRONTEND_URL = "https://vault.example.com/dashboard";

    expect(() => validateProductionConfig(env)).toThrow(
      "FRONTEND_URL must contain only the frontend origin",
    );
  });

  it("rejects a non-PostgreSQL database URL", () => {
    const env = validEnv();
    env.DATABASE_URL = "mysql://user:password@localhost:3306/vault";

    expect(() => validateProductionConfig(env)).toThrow(
      "DATABASE_URL must use PostgreSQL",
    );
  });

  it("rejects an invalid frontend URL", () => {
    const env = validEnv();
    env.FRONTEND_URL = "not-a-url";

    expect(() => validateProductionConfig(env)).toThrow(
      "FRONTEND_URL must be a valid URL",
    );
  });

  it("rejects an HTTP frontend URL in production", () => {
    const env = validEnv();
    env.FRONTEND_URL = "http://vault.example.com";

    expect(() => validateProductionConfig(env)).toThrow(
      "FRONTEND_URL must use HTTPS in production",
    );
  });

  it("rejects invalid Telegram API IDs", () => {
    const env = validEnv();
    env.TELEGRAM_API_ID = "0";

    expect(() => validateProductionConfig(env)).toThrow(
      "Invalid Telegram API ID configuration",
    );
  });

  it("rejects invalid Telegram API hashes", () => {
    const env = validEnv();
    env.TELEGRAM_API_HASH = "invalid";

    expect(() => validateProductionConfig(env)).toThrow(
      "Invalid Telegram API hash configuration",
    );
  });

  it("rejects encryption keys that are not 32 bytes", () => {
    const env = validEnv();
    env.TELEGRAM_SESSION_KEY = Buffer.alloc(16).toString("base64");

    expect(() => validateProductionConfig(env)).toThrow(
      "TELEGRAM_SESSION_KEY must be a valid Base64-encoded 32-byte key",
    );
  });

  it("rejects invalid encryption key encoding", () => {
    const env = validEnv();
    env.TELEGRAM_SESSION_KEY = "not-valid-base64!";

    expect(() => validateProductionConfig(env)).toThrow(
      "TELEGRAM_SESSION_KEY must be a valid Base64-encoded 32-byte key",
    );
  });

  it("rejects invalid ports", () => {
    const env = validEnv();
    env.PORT = "70000";

    expect(() => validateProductionConfig(env)).toThrow(
      "PORT must be an integer between 1 and 65535",
    );
  });
});

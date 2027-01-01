export function validateProductionConfig(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV !== "production") {
    return;
  }

  const required = [
    "DATABASE_URL",
    "FRONTEND_URL",
    "TELEGRAM_API_ID",
    "TELEGRAM_API_HASH",
    "TELEGRAM_SESSION_KEY",
  ] as const;

  const missing = required.filter((name) => !env[name]?.trim());

  if (missing.length > 0) {
    throw new Error(
      `Missing required production environment variables: ${missing.join(", ")}`,
    );
  }

  const databaseUrl = new URL(env.DATABASE_URL!);

  if (
    databaseUrl.protocol !== "postgres:" &&
    databaseUrl.protocol !== "postgresql:"
  ) {
    throw new Error("DATABASE_URL must use PostgreSQL");
  }

  let frontendUrl: URL;

  try {
    frontendUrl = new URL(env.FRONTEND_URL!);
  } catch {
    throw new Error("FRONTEND_URL must be a valid URL");
  }

  if (frontendUrl.protocol !== "https:") {
    throw new Error("FRONTEND_URL must use HTTPS in production");
  }

  if (frontendUrl.username || frontendUrl.password) {
    throw new Error("FRONTEND_URL must not contain credentials");
  }

  if (frontendUrl.pathname !== "/" || frontendUrl.search || frontendUrl.hash) {
    throw new Error("FRONTEND_URL must contain only the frontend origin");
  }

  const apiId = Number(env.TELEGRAM_API_ID);

  if (!Number.isSafeInteger(apiId) || apiId <= 0) {
    throw new Error("Invalid Telegram API ID configuration");
  }

  if (env.TELEGRAM_API_HASH!.length !== 32) {
    throw new Error("Invalid Telegram API hash configuration");
  }

  const encodedKey = env.TELEGRAM_SESSION_KEY!.trim();
  const encryptionKey = Buffer.from(encodedKey, "base64");

  if (
    encryptionKey.length !== 32 ||
    encryptionKey.toString("base64") !== encodedKey
  ) {
    throw new Error(
      "TELEGRAM_SESSION_KEY must be a valid Base64-encoded 32-byte key",
    );
  }

  if (env.PORT !== undefined) {
    const port = Number(env.PORT);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("PORT must be an integer between 1 and 65535");
    }
  }
}

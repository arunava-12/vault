import { Api } from "teleproto";

export function findMessageIdForRandomId(
  updates: Api.TypeUpdate[],
  randomId: string,
): number | undefined {
  const update = updates.find(
    (item) =>
      item instanceof Api.UpdateMessageID &&
      item.randomId !== undefined &&
      item.randomId.toString() === randomId,
  );

  return update instanceof Api.UpdateMessageID ? update.id : undefined;
}

export function isRandomIdDuplicateError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;

  const errorMessage =
    "errorMessage" in error && typeof error.errorMessage === "string"
      ? error.errorMessage
      : "";

  return errorMessage === "RANDOM_ID_DUPLICATE";
}

const defaultWait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Retry only Telegram's in-flight duplicate error.
 * The caller must reuse the same persisted randomId on every attempt.
 */
export async function retryRandomIdDuplicate<T>(
  operation: () => Promise<T>,
  wait: (ms: number) => Promise<void> = defaultWait,
  maxAttempts = 4,
): Promise<T> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!isRandomIdDuplicateError(error) || attempt === maxAttempts - 1) {
        throw error;
      }

      await wait(500 * (attempt + 1));
    }
  }

  throw new Error("Upload retry attempts exhausted");
}

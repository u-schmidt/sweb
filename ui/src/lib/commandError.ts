import type { TFunction } from "i18next";

export interface CommandFailure {
  code: string;
  id?: string;
  scene_id?: string;
  path?: string;
  status?: number;
  entity_type?: string;
  role?: string;
  expected?: string;
  actual?: string;
  detail?: string;
  kind?: string;
  name?: string;
  fields?: string[];
  current?: { body: string; revision: string } | null;
}

export function isCommandFailure(value: unknown): value is CommandFailure {
  return typeof value === "object" && value !== null && "code" in value && typeof value.code === "string";
}

export function commandErrorMessage(failure: CommandFailure, t: TFunction): string {
  const { code, id, scene_id, path, entity_type, role, expected, actual, status, name, fields } = failure;
  return t(`commandError.${code}`, {
    id, sceneId: scene_id, path, entityType: entity_type, role, expected, actual, status, name, fields: fields?.join(", "),
    defaultValue: t("commandError.write_failed"),
  });
}

export function draftErrorMessage(error: string | CommandFailure, t: TFunction): string {
  return typeof error === "string" ? error : commandErrorMessage(error, t);
}

/** Existing callers can still use String(error), while the editor can retain the code and conflict data. */
export class CommandError extends Error {
  constructor(readonly failure: CommandFailure, message: string) {
    super(message);
  }

  override toString(): string {
    return this.message;
  }
}

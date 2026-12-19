import { CAREER_FILE_MAX_BYTES, CAREER_FILE_ALLOWED_EXTENSIONS } from "@/shared/config/constants";

export function cn(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

export function isValidCareerFile(file: Pick<File, "name" | "size">) {
  return CAREER_FILE_ALLOWED_EXTENSIONS.test(file.name) && file.size <= CAREER_FILE_MAX_BYTES;
}

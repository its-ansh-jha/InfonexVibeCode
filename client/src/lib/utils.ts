import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Collapse directory paths down to just the filename inside a label so long
 * paths like "src/components/SceneBackdrop.tsx" render as "SceneBackdrop.tsx".
 * Keeps mobile tool-activity rows from stretching the viewport horizontally.
 */
export function shortenPaths(text: string | undefined | null): string {
  if (typeof text !== "string") return "";
  return text.replace(/(?:[\w.@-]+\/)+([\w.@-]+\.[\w]{1,8})/g, "$1");
}

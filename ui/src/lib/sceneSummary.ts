export function sceneSummary(body: string): string {
  return body.replace(/^\s*# .*(\r?\n)*/, "");
}

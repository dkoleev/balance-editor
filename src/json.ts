import type { FieldPath } from "./fields.ts";

export interface JsonLine {
  path: FieldPath;
  text: string;
}

/** Same text as JSON.stringify(value, null, 2), split into lines tagged with the field path they print. */
export function jsonLines(value: unknown, path: FieldPath): JsonLine[] {
  return lines(value, path, "", "", "");
}

function lines(
  value: unknown,
  path: FieldPath,
  prefix: string,
  suffix: string,
  pad: string,
): JsonLine[] {
  if (!value || typeof value !== "object") {
    return [
      { path, text: pad + prefix + (JSON.stringify(value) ?? "null") + suffix },
    ];
  }
  const array = Array.isArray(value);
  const entries: [PropertyKey, unknown][] = array
    ? value.map((item, index) => [index, item])
    : Object.entries(value).filter(([, item]) => item !== undefined);
  const [open, close] = array ? "[]" : "{}";
  if (!entries.length) {
    return [{ path, text: pad + prefix + open + close + suffix }];
  }
  return [
    { path, text: pad + prefix + open },
    ...entries.flatMap(([key, item], index) =>
      lines(
        item,
        [...path, key],
        array ? "" : `${JSON.stringify(key)}: `,
        index < entries.length - 1 ? "," : "",
        pad + "  ",
      ),
    ),
    { path, text: pad + close + suffix },
  ];
}

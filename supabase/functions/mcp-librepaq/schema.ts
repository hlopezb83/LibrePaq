type ObjectField = {
  type: "object";
  properties: Record<string, Field>;
  required: string[];
  additionalProperties: false;
};
type Field =
  | ObjectField
  | { type: "boolean"; const: true }
  | { type: "string"; pattern: string; description?: string }
  | { type: "integer"; minimum: number; maximum: number }
  | {
    type: "array";
    minItems: number;
    maxItems: number;
    items: ObjectField | { type: "string"; pattern: string };
  };
export const uuid = {
  type: "string",
  pattern: "^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$",
} as const;
export const fiscalUuid = {
  ...uuid,
  pattern: uuid.pattern.replaceAll("a-f", "a-fA-F"),
};
export const month = { type: "integer", minimum: 1, maximum: 12 } as const;
export const year = { type: "integer", minimum: 2000, maximum: 2200 } as const;
export const book = {
  book: {
    type: "string",
    pattern: "^(traditional|reconstructed)$",
    description: "Selecciona el auxiliar tradicional o un libro reconstruido.",
  },
  bookId: {
    ...uuid,
    description:
      "Obligatorio para el libro reconstruido. Omite en el tradicional.",
  },
} as const;
export function schema(
  properties: Record<string, Field>,
  required: string[],
): ObjectField {
  return { type: "object", properties, required, additionalProperties: false };
}
export function valid(
  input: unknown,
  rule: ReturnType<typeof schema>,
): input is Record<string, unknown> {
  if (
    !input || typeof input !== "object" || Array.isArray(input) ||
    rule.required.some((key) => !Object.hasOwn(input, key))
  ) return false;
  return Object.entries(input).every(([key, value]) => {
    if (!Object.hasOwn(rule.properties, key)) return false;
    const field = rule.properties[key];
    switch (field.type) {
      case "object":
        return valid(value, field);
      case "boolean":
        return value === field.const;
      case "integer":
        return typeof value === "number" && Number.isSafeInteger(value) &&
          value >= field.minimum && value <= field.maximum;
      case "array":
        return Array.isArray(value) && value.length >= field.minItems &&
          value.length <= field.maxItems &&
          value.every((item) =>
            field.items.type === "string"
              ? typeof item === "string" &&
                new RegExp(field.items.pattern).test(item)
              : valid(item, field.items)
          );
      case "string":
        return typeof value === "string" &&
          new RegExp(field.pattern).test(value);
    }
  });
}

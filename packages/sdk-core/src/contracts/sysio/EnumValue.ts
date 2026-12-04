/** A generated system-contract enum object (`enum X { A = 0, ... }`). */
export type SysioEnumObject = Record<string, string | number>

/**
 * Converts a generated enum cell to its numeric member.
 *
 * Table rows carry a generated enum either as its number or as its member
 * name, depending on how the node rendered the ABI enum; both resolve to the
 * same member here, and any other name or number fails with `label` in the
 * message.
 */
export function sysioEnumValue<T extends SysioEnumObject>(
  enumType: T,
  value: number | keyof T,
  label: string
): number {
  const members: SysioEnumObject = enumType,
    member = typeof value === "number" ? value : enumType[value]
  // A numeric enum maps each member number back to its name.
  if (typeof member !== "number" || typeof members[member] !== "string") {
    throw new Error(`Unknown ${label} enum value: ${String(value)}`)
  }
  return member
}

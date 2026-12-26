/** The Sheetlight mark. Sources in packages/brand. */
const LARGE =
  "M15.5 4H26.5V34.9H15.5ZM15.5 51.1H26.5V60H15.5ZM37.5 4H48.5V12.9H37.5ZM37.5 29.1H48.5V60H37.5ZM4 15.5H12.9V26.5H4ZM29.1 15.5H60V26.5H29.1ZM4 37.5H34.9V48.5H4ZM51.1 37.5H60V48.5H51.1Z";
const SMALL = "M16 4H28V32H16ZM16 52H28V60H16ZM36 4H48V12H36ZM36 32H48V60H36ZM4 16H12V28H4ZM32 16H60V28H32ZM4 36H32V48H4ZM52 36H60V48H52Z";

export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path fill="#00965a" d={size <= 24 ? SMALL : LARGE} />
    </svg>
  );
}

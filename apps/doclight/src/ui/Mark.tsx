/** The Doclight mark. Sources in packages/brand. */
const LARGE = "M9 4H34.4L29.84 15H20V49H44V29.16L55 24.6V60H9ZM37 4 55 22 44 26.56 32.44 15Z";
const SMALL = "M12 4H32L27.5 16H24V48H40V29.5L52 24.5V60H12ZM36 4 52 20 40 25 31 16Z";

export function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path fill="#2456f5" fillRule="evenodd" d={size <= 24 ? SMALL : LARGE} />
    </svg>
  );
}

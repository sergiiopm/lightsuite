/** The end stays: dates, versions and numbers are there, and it tells similar files apart. */
const END = 9;

export function FileName({ name, className = "" }: { name: string; className?: string }) {
  if (name.length < 20) return <span className={`${className} file-name`}><span>{name}</span></span>;
  // By characters as people see them, so an emoji or an accent is not cut in two.
  const letters = Array.from(new Intl.Segmenter().segment(name), ({ segment }) => segment);
  return (
    <span className={`${className} file-name`}>
      <span>{letters.slice(0, -END).join("")}</span>
      <span>{letters.slice(-END).join("")}</span>
    </span>
  );
}

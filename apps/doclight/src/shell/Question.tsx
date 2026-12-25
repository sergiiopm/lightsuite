import { question } from "@/app/messages";
import { useStore } from "@/app/store";
import { Button, Dialog } from "@/ui";

/** The modal question waiting for an answer. */
export function QuestionDialog() {
  const current = useStore(question);
  if (!current) return null;
  const { title, text, items, choices, cancel, answer } = current;
  const main = choices.find((choice) => choice.variant === "primary") ?? choices.find((choice) => choice.value === cancel)!;
  return (
    <Dialog
      key={title} alert title={title} width={460} onClose={() => answer(cancel)} onSubmit={() => answer(main.value)}
      footer={choices.map(({ value, label, variant }) => (
        <Button
          key={value} variant={variant} type={value === main.value ? "submit" : "button"} data-autofocus={value === main.value ? "" : undefined}
          onClick={value === main.value ? undefined : () => answer(value)}
        >
          {label}
        </Button>
      ))}
    >
      {text && <p>{text}</p>}
      {items && <ul className="question-items">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
    </Dialog>
  );
}

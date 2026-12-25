import { useState } from "react";
import { question, type Question } from "@/app/messages";
import { useStore } from "@/app/store";
import { Button, Checkbox, Dialog } from "@/ui";

/** The modal question waiting for an answer. */
export function QuestionDialog() {
  const current = useStore(question);
  return current && <Asked key={current.id} {...current} />;
}

function Asked({ title, text, items, options, choices, cancel, answer }: Question) {
  const [chosen, setChosen] = useState(() => (options ?? []).map(({ key }) => key));
  const main = choices.find((choice) => choice.variant === "primary") ?? choices.find((choice) => choice.value === cancel)!;
  const isOff = (needsOptions?: boolean) => Boolean(needsOptions && !chosen.length);
  return (
    <Dialog
      alert title={title} width={460} onClose={() => answer(cancel, chosen)} onSubmit={() => { if (!isOff(main.needsOptions)) answer(main.value, chosen); }}
      footer={choices.map(({ value, label, variant, needsOptions }) => (
        <Button
          key={value} variant={variant} type={value === main.value ? "submit" : "button"} data-autofocus={value === main.value ? "" : undefined}
          disabled={isOff(needsOptions)} onClick={value === main.value ? undefined : () => answer(value, chosen)}
        >
          {label}
        </Button>
      ))}
    >
      {text && <p>{text}</p>}
      {items && <ul className="question-items">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>}
      {options && (
        <div className="question-options">
          {options.map(({ key, label, detail }) => (
            <Checkbox key={key} checked={chosen.includes(key)} onChange={(on) => setChosen(on ? [...chosen, key] : chosen.filter((other) => other !== key))}>
              {label}{detail && <small>{detail}</small>}
            </Checkbox>
          ))}
        </div>
      )}
    </Dialog>
  );
}

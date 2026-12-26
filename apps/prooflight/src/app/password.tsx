/** Asks for the password of a file. */
import { useState } from "react";
import { t } from "@/app/i18n";
import { createStore, useStore } from "@/app/store";
import { Button, Dialog, TextField } from "@/ui";
import "./locales";

const asking = createStore<{ id: number; name: string; wrong: boolean; answer(password: string | null): void } | null>(null);
let last: Promise<unknown> = Promise.resolve();
let asked = 0;

/** `wrong`: the last one did not open it. Null when the person gives up. One at a time. */
export function askPassword(name: string, wrong: boolean): Promise<string | null> {
  const next = last.then(() => new Promise<string | null>((resolve) => {
    asking.set({ id: ++asked, name, wrong, answer: (password) => { asking.set(null); resolve(password); } });
  }));
  last = next;
  return next;
}

const making = createStore<{ again: boolean; answer(password: string | null): void } | null>(null);
/** `again`: it has one already. */
export const askNewPassword = (again: boolean): Promise<string | null> => new Promise((resolve) => {
  making.set({ again, answer: (password) => { making.set(null); resolve(password); } });
});

export function PasswordDialog() {
  const [now, made] = [useStore(asking), useStore(making)];
  return now ? <Asking key={now.id} {...now} /> : made && <Making {...made} />;
}
function Making({ again, answer }: { again: boolean; answer(password: string | null): void }) {
  const [password, setPassword] = useState("");
  const [same, setSame] = useState("");
  const wrong = same.length > 0 && !password.startsWith(same);
  return (
    <Dialog title={t(again ? "make.lockAgain" : "make.lockTitle")} onClose={() => answer(null)} onSubmit={() => { if (password && password === same) answer(password); }} footer={(
      <><Button onClick={() => answer(null)}>{t("common.cancel")}</Button><Button type="submit" variant="primary" disabled={!password || password !== same}>{t("make.lockDo")}</Button></>
    )}>
      <p>{t("make.lockText")}</p>
      <TextField data-autofocus type="password" autoComplete="new-password" label={t("files.password")} value={password} onChange={setPassword} />
      <TextField type="password" autoComplete="new-password" label={t("make.lockSame")} value={same} onChange={setSame} error={wrong ? t("make.lockWrong") : undefined} />
    </Dialog>
  );
}
function Asking({ name, wrong, answer }: { name: string; wrong: boolean; answer(password: string | null): void }) {
  const [password, setPassword] = useState("");
  return (
    <Dialog title={t("files.passwordTitle")} onClose={() => answer(null)} onSubmit={() => { if (password) answer(password); }} footer={(
      <><Button onClick={() => answer(null)}>{t("common.cancel")}</Button><Button type="submit" variant="primary" disabled={!password}>{t("files.passwordOpen")}</Button></>
    )}>
      <p>{t("files.passwordText", { name })}</p>
      <TextField data-autofocus type="password" label={t("files.password")} value={password} onChange={setPassword} error={wrong && !password ? t("files.passwordWrong") : undefined} />
    </Dialog>
  );
}

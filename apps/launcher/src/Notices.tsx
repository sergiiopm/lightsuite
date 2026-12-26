import { t } from "@/app/i18n";
import { dismiss, notices } from "@/app/messages";
import { useStore } from "@/app/store";
import { IconButton } from "@/ui";

export function Notices() {
  const list = useStore(notices);
  return (
    <div className="notices" role="region" aria-label={t("suite.notices")}>
      {list.map(({ id, tone, text }) => (
        <div key={id} className="notice" data-tone={tone} role="alert">
          <p>{text}</p>
          <IconButton icon="x" label={t("suite.dismiss")} onClick={() => dismiss(id)} />
        </div>
      ))}
    </div>
  );
}

/** Beside the button that presents: from where, how the slide comes in, and what goes on paper. */
import "./locales";
import { t } from "@/app/i18n";
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator } from "@/ui";
import { activeDeck } from "~/app/session";
import { CommandItem } from "~/shell/Tool";
import { PASSINGS } from "./motion";

export function PresentMenu() {
  return (
    <Menu align="end" label={t("show.more")} trigger={(props) => <IconButton label={t("show.more")} caret className="present-more" {...props} />}>
      {() => (
        <>
          <CommandItem id="show.start" /><CommandItem id="show.here" /><CommandItem id="show.script" />
          <MenuSeparator />
          <MenuLabel>{t("show.pass")}</MenuLabel>
          {activeDeck()?.slide?.transition.kind === "other" && <MenuItem checked disabled onSelect={() => undefined}>{t("show.passOther")}</MenuItem>}
          {PASSINGS.map((kind) => <CommandItem key={kind} id={`pass.${kind}`} choice />)}
          <CommandItem id="pass.all" />
          <MenuSeparator />
          <CommandItem id="file.print" />
        </>
      )}
    </Menu>
  );
}

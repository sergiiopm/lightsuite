import { useLanguage } from "@/app/i18n";
import { useStore } from "@/app/store";
import { QuestionDialog } from "@/shell/Question";
import { PasswordDialog } from "~/app/password";
import { getPaper, papers, usePaper } from "~/app/session";
import { Read } from "~/read/Read";
import { Bar } from "~/shell/Bar";
import { Empty } from "~/shell/Empty";
import { Notices } from "~/shell/Notices";
import { Palette } from "~/shell/Palette";
import { StatusBar } from "~/shell/StatusBar";
import { TitleBar } from "~/shell/TitleBar";
import { Desk } from "~/table/Desk";

export default function App() {
  useLanguage();
  const active = useStore(papers, (value) => value.active);
  const paper = getPaper(active);
  usePaper(({ find, mode, far }) => [find !== null, mode, far], [false, "read", false]);
  return (
    <>
      <TitleBar />
      <Bar />
      <main className="work">
        {!paper ? <Empty /> : paper.far ? <Desk key={paper.key} paper={paper} /> : <Read key={paper.key} paper={paper} />}
        <Notices />
      </main>
      <StatusBar />
      <Palette />
      <QuestionDialog />
      <PasswordDialog />
    </>
  );
}

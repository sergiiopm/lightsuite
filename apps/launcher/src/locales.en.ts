import type { es } from "./locales.es";

export const en: typeof es = {
  install: "Install", update: "Update", open: "Open", uninstall: "Uninstall", cancel: "Cancel",
  installApp: "Install {app}", updateApp: "Update {app}", openApp: "Open {app}", moreApp: "More for {app}",
  waiting: "Waiting…", installing: "Installing…", updating: "Updating…", uninstalling: "Uninstalling…",
  waitingApp: "{app}, waiting", installingApp: "Installing {app}", updatingApp: "Updating {app}", uninstallingApp: "Uninstalling {app}",
  updateTo: "Version {version}",
  renew: "Update Lightsuite", renewing: "Updating Lightsuite", renewTo: "Version {version}. It updates by itself when closed.",
  apps: "Apps", recent: "Recent", noRecent: "The documents you open are listed here.", now: "just now",
  uninstallTitle: "Uninstall {app}?", uninstallText: "Your documents and settings stay.",
  notices: "Notices", dismiss: "Close notice",
  minimize: "Minimize", maximize: "Maximize", restore: "Restore", closeWindow: "Close",
  damaged: "The installer of {app} is damaged. Install Lightsuite again.",
  appOpen: "{app} is open. Save and close it.",
  installUnfinished: "The installation of {app} did not finish. Try again.",
  uninstallUnfinished: "{app} was not completely uninstalled. Try again.",
  gone: "{name} is no longer in its folder. If you moved it, open it from the new one.",
  noStart: "{app} does not start. Uninstall it and install it again, your documents stay.",
  busy: "{app} is not ready yet. Wait until it finishes.",
  notListed: "{name} is no longer in the list. Open it from its folder.",
  notRenewed: "Lightsuite was not updated. Try again.",
  unknown: "Something went wrong. Close Lightsuite and open it again.",
};

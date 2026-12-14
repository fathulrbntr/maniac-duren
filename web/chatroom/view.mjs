const paths = {
  eye: "M2 12S5 5 12 5s10 7 10 7-3 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hidden:
    "M3 3l18 18M9 5.5A10 10 0 0 1 12 5c7 0 10 7 10 7s-.7 1.7-2.7 3.6M6 7.1A15 15 0 0 0 2 12s3 7 10 7a11 11 0 0 0 5.2-1.5M10 10a3 3 0 0 0 4 4",
  person: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-1a8 6 0 0 1 16 0v1",
  group:
    "M14 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM3 20a7.5 6 0 0 1 15 0M17 5a3.3 3.3 0 0 1 0 6.2M19 15a5 5 0 0 1 3 5",
  lock: "M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2Zm1 0V7a5 5 0 0 1 10 0v3m-5 5v2",
  new: "M11 4H6a3 3 0 0 0-3 3v11a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-6M9 15l1-4 8-8a2.1 2.1 0 0 1 3 3l-8 8-4 1Zm8-11 3 3",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m7-7-7 7 7 7",
  close: "M6 6l12 12M18 6 6 18",
  down: "m5 9 7 7 7-7",
  search: "M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0ZM16 16l5 5",
  out: "M10 4H6q-2 0-2 2v12q0 2 2 2h4M9 12h12m-5-5 5 5-5 5",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 11v5m0-9v.3",
  clip: "M21 11 12 20a6 6 0 0 1-8.5-8.5L13 2a4 4 0 0 1 5.7 5.7L9 17.4a2 2 0 0 1-2.8-2.8L15 6",
  send: "M3 3 22 12 3 21l3-9-3-9Zm3 9h15",
  check: "m4 12 5 5L20 6",
  video: "M9 6v12l10-6-10-6Z",
  photo:
    "M5 4h14a2 2 0 0 1 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM3 17l6-6 4 4 3-3 5 5M16 8v.5",
};
export const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + paths[name] + '"/></svg>';
export const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
export const video = (path) => /\.(mp4|webm|mov)$/.test(path);
export function avatar(name, group = false) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    '<span aria-hidden="true" class="avatar t' +
    (group ? 0 : name.charCodeAt(0) % 5) +
    '">' +
    (group ? icon("group") : esc(initials)) +
    "</span>"
  );
}
export function identity(name, note = "", group = false) {
  return (
    avatar(name, group) +
    '<span class="copy"><b>' +
    esc(name) +
    "</b>" +
    (note ? "<small>" + esc(note) + "</small>" : "") +
    "</span>"
  );
}
const dayFormat = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Jakarta",
});
const clock = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Jakarta",
  hourCycle: "h23",
});
export const time = (value) => clock.format(new Date(value)).replace(".", ":");
export function day(value) {
  const label = dayFormat.format(new Date(value));
  return label === dayFormat.format(Date.now())
    ? "Hari ini"
    : label === dayFormat.format(Date.now() - 86400000)
      ? "Kemarin"
      : label;
}
export const recent = (value) => (day(value) === "Hari ini" ? time(value) : day(value));
export function bubble(msg, mine, author) {
  const el = document.createElement("article");
  el.className = "bubble" + (mine ? " mine" : "");
  const isVideo = video(msg.attachment);
  el.innerHTML =
    (author ? "<strong>" + esc(author) + "</strong>" : "") +
    (msg.attachment
      ? '<button class="media-load">' +
        icon(isVideo ? "video" : "photo") +
        (isVideo ? "Putar video" : "Buka foto") +
        "</button>"
      : "") +
    (msg.body ? '<p dir="auto">' + esc(msg.body) + "</p>" : "") +
    "<time>" +
    time(msg.sent_at) +
    (mine ? icon("check") : "") +
    "</time>";
  return el;
}

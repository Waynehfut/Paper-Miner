/**
 * Five-star rating column backed by the Zotero `rate` Extra field.
 *
 * This mirrors the EndNote-style rating used by zotero-style: the value is
 * stored as `rate: 1..5` in the item's Extra field, so it survives restarts,
 * can be exported, and does not pollute the tag selector. Clicking a star sets
 * the rating; clicking the current rating clears it.
 */

import { config } from "../../../package.json";
import { htmlEl } from "../journal/dom";
import { t } from "../../utils/i18n";
import { ensureItemData } from "../../utils/item";
import { errorToString, log } from "../../utils/log";
import { toast } from "../../utils/ui";

export const RATING_COLUMN_KEY = "paperminerRating";
export const RATING_FIELD = "rate";
export const MAX_RATING = 5;
/** One tag per score so the Zotero tag selector can filter by rating. */
export const RATING_TAGS = ["⭐1", "⭐2", "⭐3", "⭐4", "⭐5"] as const;

export function ratingTag(value: number): string {
  return RATING_TAGS[Math.min(MAX_RATING, Math.max(1, value)) - 1];
}

let registeredKey: string | false | null = null;

function getExtra(item: Zotero.Item): string {
  try {
    return String(item.getField("extra") || "");
  } catch {
    return "";
  }
}

/** Read the rating from ⭐N tags, falling back to Extra `rate: N`. */
export function getRating(item: Zotero.Item | null | undefined): number {
  if (!item) return 0;
  try {
    const tags = new Set((item.getTags?.() || []).map((tag) => tag.tag));
    for (let value = MAX_RATING; value >= 1; value -= 1) {
      if (tags.has(ratingTag(value))) return value;
    }
  } catch {
    // fall through to Extra
  }
  const match = /^\s*rate\s*:\s*(\d+)\s*$/im.exec(getExtra(item));
  if (!match) return 0;
  return Math.min(MAX_RATING, Math.max(0, Number.parseInt(match[1], 10) || 0));
}

function hasChildItem(item: unknown): boolean {
  const ref = item as { isRegularItem?: () => boolean } | null;
  return Boolean(
    ref && typeof ref.isRegularItem === "function" && !ref.isRegularItem(),
  );
}

/** Write rating tags plus the zotero-style Extra `rate: N` field. */
export async function setRating(
  item: Zotero.Item,
  rating: number,
): Promise<number> {
  const value = Math.min(MAX_RATING, Math.max(0, Math.round(rating)));
  await ensureItemData(item, ["tags", "itemData"]);
  const current = new Set((item.getTags?.() || []).map((tag) => tag.tag));
  for (const tag of RATING_TAGS) {
    if (current.has(tag)) item.removeTag(tag);
  }
  if (value > 0) item.addTag(ratingTag(value));
  const lines = getExtra(item)
    .split(/\r?\n/)
    .filter((line) => !/^\s*rate\s*:\s*\d+\s*$/i.test(line));
  if (value > 0) {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push(`${RATING_FIELD}: ${value}`);
  }
  await item.setField("extra", lines.join("\n"));
  await item.saveTx();
  refreshRatingColumn();
  return value;
}

async function setRatingByID(itemID: number, rating: number): Promise<void> {
  try {
    const item = await Zotero.Items.getAsync(itemID);
    if (!item || !item.isRegularItem()) return;
    const next = getRating(item) === rating ? 0 : rating;
    await setRating(item, next);
    toast(
      next > 0
        ? t("rating-set", "已评分 { count } 星", { count: next })
        : t("rating-cleared", "已清除评分"),
      "success",
    );
  } catch (error) {
    log("set rating failed:", errorToString(error));
    toast(t("rating-failed", "评分失败"), "fail");
  }
}

function ratingDataProvider(item: Zotero.Item): string {
  if (
    !item ||
    typeof item.isRegularItem !== "function" ||
    !item.isRegularItem()
  ) {
    return "";
  }
  return `${getRating(item)}|${item.id}`;
}

function paintStars(container: HTMLElement, rating: number): void {
  const stars = Array.from(
    container.querySelectorAll(".pm-rating-star"),
  ) as HTMLElement[];
  stars.forEach((star, index) => {
    const filled = index < rating;
    star.textContent = filled ? "⭐️" : "☆";
    star.classList.toggle("pm-rating-star-filled", filled);
  });
}

function renderRatingCell(
  _index: number,
  data: string,
  column: { className?: string },
  _isFirstColumn: boolean,
  doc: Document,
): HTMLElement {
  const cell = htmlEl(doc, "span", {
    class: `cell ${column?.className || ""} pm-rating-cell`.trim(),
  });
  const match = /^(\d+)\|(\d+)$/.exec(String(data || ""));
  if (!match) return cell;
  const rating = Math.min(MAX_RATING, Number.parseInt(match[1], 10) || 0);
  const itemID = Number(match[2]);
  cell.dataset.itemId = String(itemID);
  const stars = htmlEl(doc, "span", { class: "pm-rating-stars" });
  for (let index = 1; index <= MAX_RATING; index += 1) {
    const star = htmlEl(doc, "span", {
      class: "pm-rating-star",
      text: index <= rating ? "⭐️" : "☆",
      attrs: {
        role: "button",
        tabindex: "0",
        "data-rating": String(index),
        "aria-label": t("rating-star", "评为 { count } 星", { count: index }),
        title: t("rating-star", "评为 { count } 星", { count: index }),
      },
    });
    star.classList.toggle("pm-rating-star-filled", index <= rating);
    star.addEventListener("mouseenter", () => paintStars(cell, index));
    star.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void setRatingByID(itemID, index);
    });
    star.addEventListener("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      if (key === "Enter" || key === " ") {
        event.preventDefault();
        event.stopPropagation();
        void setRatingByID(itemID, index);
      }
    });
    stars.appendChild(star);
  }
  cell.addEventListener("mouseleave", () => paintStars(cell, rating));
  cell.appendChild(stars);
  return cell;
}

const clickHandlers = new Map<Document, (event: MouseEvent) => void>();
let lastHandledAt = 0;

function findRatingTarget(
  doc: Document,
  event: MouseEvent,
): { itemID: number; rating: number } | null {
  let star = (event.target as Element | null)?.closest?.(
    ".pm-rating-star",
  ) as HTMLElement | null;
  let cell = star?.closest(".pm-rating-cell") as HTMLElement | null;
  if (!cell) {
    try {
      const point = doc.elementFromPoint(event.clientX, event.clientY);
      star = point?.closest?.(".pm-rating-star") as HTMLElement | null;
      cell =
        (star?.closest(".pm-rating-cell") as HTMLElement | null) ||
        (point?.closest?.(".pm-rating-cell") as HTMLElement | null);
    } catch {
      // ignore
    }
  }
  if (!cell) {
    // Zotero's virtualized table may deliver the row/cell element instead of
    // the nested star span. Find the cell geometrically as a last resort.
    const cells = Array.from(doc.querySelectorAll(".pm-rating-cell"));
    cell =
      (cells.find((entry) => {
        const rect = (entry as HTMLElement).getBoundingClientRect();
        return (
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        );
      }) as HTMLElement | null) || null;
  }
  if (!cell?.dataset.itemId) return null;
  const itemID = Number(cell.dataset.itemId);
  if (!itemID) return null;
  if (!star) {
    const stars = Array.from(
      cell.querySelectorAll(".pm-rating-star"),
    ) as HTMLElement[];
    star =
      stars.find((entry) => {
        const rect = entry.getBoundingClientRect();
        return event.clientX >= rect.left && event.clientX <= rect.right;
      }) || null;
  }
  const rating = Number(star?.dataset.rating || 0);
  return rating ? { itemID, rating } : null;
}

/** Install the rating click delegate on one main-window document. */
export function installRatingTreeClickHandler(
  win: _ZoteroTypes.MainWindow | Window | null = Zotero.getMainWindow(),
): void {
  const doc = win?.document;
  if (!doc || clickHandlers.has(doc)) return;
  const handler = (event: MouseEvent) => {
    const target = findRatingTarget(doc, event);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    if (now - lastHandledAt < 450) return;
    lastHandledAt = now;
    void setRatingByID(target.itemID, target.rating);
  };
  doc.addEventListener("mousedown", handler, true);
  doc.addEventListener("click", handler, true);
  clickHandlers.set(doc, handler);
}

/** Remove the click delegate from one main window, or all windows. */
export function removeRatingTreeClickHandler(
  win?: _ZoteroTypes.MainWindow | Window | null,
): void {
  if (win) {
    const doc = win.document;
    const handler = doc ? clickHandlers.get(doc) : undefined;
    if (doc && handler) {
      doc.removeEventListener("mousedown", handler, true);
      doc.removeEventListener("click", handler, true);
      clickHandlers.delete(doc);
    }
    return;
  }
  for (const [doc, handler] of [...clickHandlers]) {
    try {
      doc.removeEventListener("mousedown", handler, true);
      doc.removeEventListener("click", handler, true);
    } catch {
      // window already gone
    }
  }
  clickHandlers.clear();
}

export function refreshRatingColumn(): void {
  if (hasChildItem(Zotero.getActiveZoteroPane()?.getSelectedItems?.()?.[0])) {
    return;
  }
  try {
    Zotero.ItemTreeManager.refreshColumns();
  } catch (error) {
    log("refresh rating column failed:", errorToString(error));
  }
}

export async function registerRatingColumn(): Promise<void> {
  if (registeredKey) return;
  if (!Zotero.ItemTreeManager?.registerColumn) return;
  try {
    const key = await Zotero.ItemTreeManager.registerColumn({
      dataKey: RATING_COLUMN_KEY,
      label: t("rating-column-label", "评分"),
      pluginID: config.addonID,
      enabledTreeIDs: ["main"],
      width: "96",
      minWidth: 78,
      showInColumnPicker: true,
      zoteroPersist: ["width", "hidden", "sortDirection"],
      dataProvider: ratingDataProvider,
      renderCell: renderRatingCell,
    });
    if (!key) {
      log("registerRatingColumn returned false");
      return;
    }
    registeredKey = key;
    // Zotero 11 supports multiple main windows; each has its own item tree.
    for (const win of Zotero.getMainWindows?.() || []) {
      installRatingTreeClickHandler(win);
    }
    installRatingTreeClickHandler();
  } catch (error) {
    log("registerRatingColumn failed:", errorToString(error));
  }
}

export async function unregisterRatingColumn(): Promise<void> {
  if (!registeredKey) return;
  try {
    await Zotero.ItemTreeManager.unregisterColumn(registeredKey);
  } catch (error) {
    log("unregisterRatingColumn failed:", errorToString(error));
  }
  registeredKey = null;
  removeRatingTreeClickHandler();
}

export const __testing = { ratingDataProvider, renderRatingCell };

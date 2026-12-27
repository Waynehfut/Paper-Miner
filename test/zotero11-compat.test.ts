import { assert } from "chai";
import { findSummaryNote } from "../src/modules/ai/summary";
import { getRating, setRating } from "../src/modules/ui/ratingColumn";
import { getPref, setPref } from "../src/utils/prefs";

describe("Zotero 11 lazy item data", function () {
  this.timeout(60000);

  it("loads child notes/tags and item data on demand", async function () {
    const unload = (Zotero.Items as any).unload;
    if (typeof unload !== "function") this.skip();
    const previousTag = getPref("summaryTag");
    setPref("summaryTag", "PaperMiner-Z11Test" as never);
    const paper = new Zotero.Item("journalArticle");
    paper.libraryID = Zotero.Libraries.userLibraryID;
    paper.setField("title", "Zotero 11 lazy data test");
    await paper.saveTx();
    const note = new Zotero.Item("note");
    note.libraryID = paper.libraryID;
    note.parentID = paper.id;
    note.setNote("<p>summary</p>");
    note.addTag("PaperMiner-Z11Test");
    await note.saveTx();
    const paperID = paper.id;
    const noteID = note.id;
    try {
      unload.call(Zotero.Items, paperID, noteID);
      const reloaded = await Zotero.Items.getAsync(paperID);
      assert.ok(reloaded);
      const found = await findSummaryNote(reloaded!);
      assert.equal(found?.id, noteID);
      assert.deepEqual(reloaded!.getNotes(), [noteID]);

      await setRating(reloaded!, 3);
      assert.equal(getRating(reloaded!), 3);
      assert.isTrue(reloaded!.getTags().some((tag) => tag.tag === "⭐3"));
    } finally {
      setPref("summaryTag", previousTag as never);
      try {
        const loadedNote = await Zotero.Items.getAsync(noteID);
        if (loadedNote) {
          await (loadedNote as any).loadDataType("tags");
          await loadedNote.eraseTx();
        }
        const loadedPaper = await Zotero.Items.getAsync(paperID);
        if (loadedPaper) await loadedPaper.eraseTx();
      } catch {
        // cleanup best effort
      }
    }
  });
});

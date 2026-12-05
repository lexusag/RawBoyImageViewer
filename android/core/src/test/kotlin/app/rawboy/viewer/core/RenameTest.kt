package app.rawboy.viewer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The cases of the Mac app's `RenameTemplateTests.swift`: keep the two in step. */
class RenameTemplateTest {
    private val ctx = RenameContext(
        fileName = "IMG_1234.CR2", camera = "Canon EOS R5", lens = null, iso = 400, date = "2026:11:11 14:30:05",
        folder = "Trip", index = 7,
    )

    @Test
    fun hashesAreZeroPaddedCounters() {
        assertEquals("7", RenameTemplate.apply("#", ctx))
        assertEquals("07", RenameTemplate.apply("##", ctx))
        assertEquals("007", RenameTemplate.apply("###", ctx))
        assertEquals("a_007_b_7", RenameTemplate.apply("a_###_b_#", ctx))
    }

    @Test
    fun counterWiderThanItsHashesIsNotCut() {
        assertEquals("1234", RenameTemplate.apply("##", ctx.copy(index = 1234)))
    }

    @Test
    fun keywordsAreCaseInsensitive() {
        assertEquals("IMG_1234-400", RenameTemplate.apply("{NAME}-{Iso}", ctx))
        assertEquals("Canon EOS R5 Trip", RenameTemplate.apply("{camera} {folder}", ctx))
    }

    @Test
    fun dateKeywords() {
        assertEquals("2026-11-11_14-30-05", RenameTemplate.apply("{date}_{time}", ctx))
        assertEquals("261111-143005", RenameTemplate.apply("{yy}{month}{day}-{hour}{minute}{second}", ctx))
    }

    @Test
    fun missingValuesAreLeftOutAndUnknownWordsStay() {
        assertEquals("ab", RenameTemplate.apply("a{lens}b", ctx))
        assertEquals("{nmae}", RenameTemplate.apply("{nmae}", ctx))
        assertEquals("xy", RenameTemplate.apply("x{date}y", ctx.copy(date = null)))
    }

    @Test
    fun illegalCharactersBecomeUnderscores() {
        assertEquals("a_b_c", RenameTemplate.apply("a/b:c", ctx))
        assertEquals("name", RenameTemplate.sanitize("  .name. "))
        assertEquals("_CON", RenameTemplate.sanitize("CON"))
    }

    @Test
    fun literalNamesKeepHashesAndBraces() {
        assertEquals("Shot #3 {a}", RenameTemplate.apply("Shot #3 {a}", ctx, literal = true))
        assertEquals("a_b", RenameTemplate.apply("a/b", ctx, literal = true))
    }

    @Test
    fun emptyTemplateMeansOriginalName() {
        assertEquals("IMG_1234", RenameTemplate.apply("  ", ctx))
    }

    @Test
    fun nothingLeftIsEmpty() {
        assertEquals("", RenameTemplate.apply("{lens}", ctx))
    }
}

class RenamePlanTest {
    private fun photo(files: List<String>, sidecars: List<String> = emptyList()): Pair<PhotoGroup, RenameContext> {
        val group = PhotoGroups.group(files + sidecars)[0]
        return group to RenameContext(fileName = group.main)
    }

    @Test
    fun numbersInOrderFromStart() {
        val items = RenamePlan.make(listOf(photo(listOf("A.CR2")), photo(listOf("B.CR2"))), "trip_###", 8, listOf("A.CR2", "B.CR2"))
        assertEquals(listOf("trip_008.CR2", "trip_009.CR2"), items.map { it.newMain })
        assertTrue(RenamePlan.canApply(items))
    }

    @Test
    fun companionsAndSidecarsFollow() {
        val items = RenamePlan.make(
            listOf(photo(listOf("IMG_1.CR2", "IMG_1.JPG"), listOf("IMG_1.CR2.xmp", "IMG_1.xmp", "IMG_1_01.CR2.xmp"))),
            "x", 1, emptyList(),
        )
        assertEquals(listOf("x.CR2", "x.JPG", "x.CR2.xmp", "x.xmp", "x_01.CR2.xmp"), items[0].files.map { it.second })
    }

    @Test
    fun takenNameBlocks() {
        val items = RenamePlan.make(listOf(photo(listOf("A.CR2"))), "B", 1, listOf("A.CR2", "B.CR2"))
        assertEquals(RenameItem.Status.Conflict("B.CR2 already exists"), items[0].status)
        assertFalse(RenamePlan.canApply(items))
    }

    @Test
    fun sameNameForTwoPhotosBlocks() {
        val items = RenamePlan.make(listOf(photo(listOf("A.CR2")), photo(listOf("B.CR2"))), "same", 1, listOf("A.CR2", "B.CR2"))
        assertTrue(items.all { it.status == RenameItem.Status.Conflict("Same name as another photo") })
    }

    @Test
    fun shiftingNamesWithinTheSelectionIsFine() {
        val items = RenamePlan.make(listOf(photo(listOf("P1.CR2")), photo(listOf("P2.CR2"))), "P#", 2, listOf("P1.CR2", "P2.CR2"))
        assertEquals(listOf("P2.CR2", "P3.CR2"), items.map { it.newMain })
        assertTrue(RenamePlan.canApply(items))
    }

    @Test
    fun caseOnlyChangeIsAllowed() {
        val items = RenamePlan.make(listOf(photo(listOf("img_1.cr2"))), "IMG_1", 1, listOf("img_1.cr2"))
        assertEquals(RenameItem.Status.Ok, items[0].status)
    }

    @Test
    fun unchangedAndEmpty() {
        val items = RenamePlan.make(listOf(photo(listOf("A.CR2"))), "{name}", 1, listOf("A.CR2"))
        assertEquals(RenameItem.Status.Unchanged, items[0].status)
        assertFalse(RenamePlan.canApply(items))
        val empty = RenamePlan.make(listOf(photo(listOf("A.CR2"))), "{lens}", 1, listOf("A.CR2"))
        assertEquals(RenameItem.Status.Conflict("Empty name"), empty[0].status)
    }

    @Test
    fun plainReplaceIsCaseInsensitiveUnlessAsked() {
        val r = RenameReplace(find = "img", replace = "Trip")
        assertEquals("Trip_1 Trip_2", r.apply("IMG_1 img_2"))
        assertEquals("IMG_1 Trip_2", r.copy(caseSensitive = true).apply("IMG_1 img_2"))
    }

    @Test
    fun plainReplaceTakesRegexCharactersLiterally() {
        val r = RenameReplace(find = "(1)", replace = "$1")
        assertEquals("a$1b", r.apply("a(1)b"))
        assertNull(r.error)
    }

    @Test
    fun regexReplaceUsesGroups() {
        assertEquals("Trip-0042", RenameReplace(find = "IMG_(\\d+)", replace = "Trip-$1", regex = true).apply("IMG_0042"))
    }

    @Test
    fun invalidRegexIsReportedAndChangesNothing() {
        val r = RenameReplace(find = "(", replace = "x", regex = true)
        assertNotNull(r.error)
        assertEquals("a(b", r.apply("a(b"))
        assertNull(RenameReplace(find = "(", replace = "x").error)
    }

    @Test
    fun emptyFindDoesNothing() {
        assertFalse(RenameReplace(find = "", replace = "x").isActive)
        assertEquals("abc", RenameReplace(find = "", replace = "x").apply("abc"))
    }

    @Test
    fun replaceOnTheResultOrOnTheOriginalName() {
        val result = RenamePlan.make(
            listOf(photo(listOf("IMG_1.CR2"))), "{name}_{date}", 1, emptyList(),
            replace = RenameReplace(find = "IMG", replace = "Trip", target = RenameReplace.Target.RESULT),
        )
        assertEquals("Trip_1_.CR2", result[0].newMain)
        val original = RenamePlan.make(
            listOf(photo(listOf("IMG_1.CR2"))), "IMG-{name}", 1, emptyList(),
            replace = RenameReplace(find = "IMG", replace = "Trip", target = RenameReplace.Target.ORIGINAL),
        )
        assertEquals("IMG-Trip_1.CR2", original[0].newMain)
    }

    @Test
    fun replacedOriginalNameKeepsDotsInTheStem() {
        val items = RenamePlan.make(
            listOf(photo(listOf("IMG_1.CR2"))), "{name}", 1, emptyList(),
            replace = RenameReplace(find = "IMG_", replace = "v1.2-", target = RenameReplace.Target.ORIGINAL),
        )
        assertEquals("v1.2-1.CR2", items[0].newMain)
    }

    @Test
    fun replaceCombinesWithNumbersAndStillBlocksCollisions() {
        val items = RenamePlan.make(
            listOf(photo(listOf("A1.CR2")), photo(listOf("A2.CR2"))), "{name}", 1, emptyList(),
            replace = RenameReplace(find = "\\d", replace = "", regex = true),
        )
        assertTrue(items.all { it.status == RenameItem.Status.Conflict("Same name as another photo") })
        val single = RenamePlan.make(
            listOf(photo(listOf("A1.CR2"))), "A1", 1, listOf("A1.CR2"), literal = true,
            replace = RenameReplace(find = "A", replace = "B"),
        )
        assertEquals("B1.CR2", single[0].newMain)
    }

    @Test
    fun badRegexLeavesThePlanAlone() {
        val items = RenamePlan.make(
            listOf(photo(listOf("A.CR2"))), "x", 1, emptyList(),
            replace = RenameReplace(find = "[", replace = "y", regex = true),
        )
        assertEquals("x.CR2", items[0].newMain)
    }

    @Test
    fun replaceResultIsSanitised() {
        val items = RenamePlan.make(
            listOf(photo(listOf("A.CR2"))), "a-b", 1, emptyList(),
            replace = RenameReplace(find = "-", replace = "/"),
        )
        assertEquals("a_b.CR2", items[0].newMain)
    }
}

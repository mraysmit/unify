package dev.mars.unify.server;

import dev.mars.jtable.io.common.size.SizeEstimate;
import dev.mars.jtable.io.common.size.SourceSize;
import dev.mars.jtable.pipeline.selection.*;
import java.nio.file.Files;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class EngineMatrixTest {
    @Test void realSourcesAndPublishedResultsAgree(@TempDir Path dir) throws Exception {
        for (var shape : ShapeClass.values()) {
            var results = new HashSet<String>();
            for (var engine : List.of("sqlite","duckdb")) {
                var run = EngineMatrix.run(dir, engine, shape, 1000, true);
                assertFalse(run.budgetFailure());
                assertFalse(run.version().isBlank());
                assertTrue(run.elapsed() >= run.startup() && run.startup() > 0);
                assertFalse(run.output().isBlank());
                results.add(run.output());
            }
            assertEquals(1,results.size(),shape.name());
        }
    }

    @Test void measuredProfileCoversEveryBoundary() throws Exception {
        var profile = SelectionProfile.parse(Files.readString(Path.of("../data/qualification/windows-11-jdk25.json")));
        var cases = new ArrayList<>(profile.testedUseCases().values());
        assertEquals(120,cases.size());
        assertEquals(List.of(),ReleaseCheck.qualification(profile,cases));
        var installed = Map.of("sqlite",profile.engineVersions().get("sqlite").min(),
                "duckdb",profile.engineVersions().get("duckdb").min());
        var selector = new EngineSelector(profile,installed,null);
        for (var rule : profile.useCases()) {
            var budget = rule.budgets().contains(SelectionInputs.BudgetClass.DEFAULT) ? profile.defaultBudgets()
                    : new SelectionProfile.Budgets(16L<<20,32L<<20,0);
            var warm = rule.states().contains(SelectionInputs.EngineState.WARM) ? installed.keySet() : Set.<String>of();
            for (long rows : List.of(rule.records().from(),Math.min(rule.records().to()-1,10_000_000L))) {
                var source = new EngineSelection.SourceReport("Facts",SourceSize.exactCount(rows),
                        new SizeEstimate(rows,rows,true,false));
                var request = new EngineSelector.Request(null,null,true,rule.shapes().iterator().next(),
                        List.of(source),budget,warm);
                if (rule.engine() == null) {
                    assertThrows(SelectionException.class, () -> selector.select(request));
                } else {
                    var actual = selector.select(request);
                    assertEquals(rule.id(),actual.useCase());
                    assertEquals(rule.engine(),actual.engine());
                    assertEquals(profile.version(),actual.profileVersion());
                    assertEquals(SelectionInputs.Mode.AUTOMATIC,actual.mode());
                    assertEquals(installed,actual.installed());
                    assertEquals(List.of(source),actual.sources());
                    assertEquals(budget,actual.budgets());
                }
            }
        }
    }

    @Test void refusesIncompleteEvidence() {
        assertThrows(IllegalArgumentException.class, () -> EngineMatrix.summarise(List.of(),"missing"));
    }
}

/*
 * Copyright 2025 Mark Andrew Ray-Smith Cityline Ltd
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package dev.mars.jtable.pipeline.selection;

import dev.mars.jtable.pipeline.selection.SelectionProfile.UseCase;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * The release gate of AC62 and TD09: every release reruns the use-case tests and compares them
 * with the shipped profile. Any contradicted use case blocks the release until the profile is
 * regenerated from the new results.
 */
public final class ReleaseCheck {

    private ReleaseCheck() {
    }

    /**
     * The reasons the rerun contradicts the profile; empty when the release may ship. A rerun
     * contradicts the profile when a tested use case decides a different engine from the profile
     * use case it falls in, has incomplete metrics, or when a tested use case the profile cites
     * was not rerun.
     */
    public static List<String> contradictions(SelectionProfile profile, List<TestedUseCase> rerun) {
        List<String> problems = new ArrayList<>();
        Set<String> rerunIds = new HashSet<>();
        for (TestedUseCase t : rerun) {
            if (!rerunIds.add(t.id())) {
                problems.add("duplicate rerun of " + t.id());
            }
            TestedUseCase expected = profile.testedUseCases().get(t.id());
            if (expected == null) {
                problems.add("unknown tested use case " + t.id());
                continue;
            }
            if (t.shape() != expected.shape() || t.records() != expected.records()
                    || !Objects.equals(t.width(), expected.width()) || !Objects.equals(t.sources(), expected.sources())
                    || t.state() != expected.state() || t.budget() != expected.budget()
                    || !Objects.equals(t.os(), expected.os())) {
                problems.add("workload changed for " + t.id());
            }
            for (String engine : SelectionProfile.ENGINES) {
                var run = t.results().get(engine);
                if (run == null) continue;
                if (!Objects.equals(run.dataShape(), expected.results().get(engine).dataShape())) {
                    problems.add("data shape changed for " + t.id() + " on " + engine);
                }
                try {
                    if (run.engineVersion() != null && !profile.engineVersions().get(engine).contains(run.engineVersion())) {
                        problems.add("untested version of " + engine + " for " + t.id());
                    }
                } catch (IllegalArgumentException e) {
                    problems.add("invalid version of " + engine + " for " + t.id());
                }
            }
            problems.addAll(t.problems(SelectionProfile.ENGINES));
            UseCase useCase = profile.match(t);
            Optional<String> decided = t.decide(profile.tieMargin());
            if (!Objects.equals(decided.orElse(null), useCase.engine())) {
                problems.add("rerun of " + t.id() + " decides " + label(decided.orElse(null)) + " but profile use case "
                        + useCase.id() + " selects " + label(useCase.engine()));
            }
        }
        for (UseCase useCase : profile.useCases()) {
            for (String cited : useCase.evidence()) {
                if (!rerunIds.contains(cited)) {
                    problems.add("tested use case " + cited + " cited by " + useCase.id() + " was not rerun");
                }
            }
        }
        return problems;
    }

    /**
     * A mechanically valid selector can be derived from a single size per bucket. Release
     * evidence also has to span the documented workload matrix on each supported OS.
     */
    public static List<String> qualification(SelectionProfile profile, List<TestedUseCase> rerun) {
        var issues = new ArrayList<>(contradictions(profile, rerun));
        var cited = new HashSet<String>();
        for (var rule : profile.useCases()) cited.addAll(rule.evidence());
        for (var os : profile.operatingSystems()) {
            var workloads = rerun.stream().filter(t -> os.equals(t.os()) && cited.contains(t.id())).toList();
            for (var shape : ShapeClass.values()) {
                for (var state : SelectionInputs.EngineState.values()) {
                    for (var budget : SelectionInputs.BudgetClass.values()) {
                        var sizes = new java.util.TreeSet<>(List.of(1_000L, 10_000L, 100_000L, 1_000_000L, 10_000_000L));
                        for (var run : workloads)
                            if (run.shape() == shape && run.state() == state && run.budget() == budget)
                                sizes.remove(run.records());
                        if (!sizes.isEmpty()) issues.add(os + " missing " + shape + " " + state + " " + budget + " sizes " + sizes);
                    }
                }
            }
            for (String width : List.of("narrow", "medium", "wide"))
                if (workloads.stream().noneMatch(t -> width.equals(t.width()))) issues.add(os + " missing width " + width);
            for (String source : List.of("file", "jdbc", "http"))
                if (workloads.stream().noneMatch(t -> t.sources() != null &&
                        List.of(t.sources().split("[+]")).contains(source))) issues.add(os + " missing source " + source);
            for (int n : List.of(1, 2, 4))
                if (workloads.stream().noneMatch(t -> t.sources() != null && t.sources().split("[+]").length == n))
                    issues.add(os + " missing " + n + "-source workload");
        }
        return List.copyOf(issues);
    }

    private static String label(String engine) {
        return engine == null ? "no engine" : engine;
    }
}

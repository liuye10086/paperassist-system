---
name: bio-report-reading
description: Write a reader report from fixed Bulk, single-cell or spatial transcriptomics results, figures and tables.
metadata:
  category: analysis
  version: "1.0.2"
---

Open the abstract with an affirmative statement of what the selected results show. Use two or three sentences for the answer, the few quantities needed to support it, and their closest figure or worksheet. Scope the finding by naming the comparison and observation unit. Use key_findings for the supporting estimates, precision and worth of any follow-up. Keep exact values that affect the judgment. Move details such as diagnostic tests, row inventories and secondary estimates into the relevant section.

## Report sections

- **design_and_data** Describe how the data address the question. Identify the measured material, comparison and relevant design units. Give the documented numbers of samples, donors, libraries, sections, cells or spots that matter to the comparison.
- **quality_control** Give the issue, its scope, and its consequence together. Identify the affected units or features, how they were handled, and which estimates or comparisons remain available. Distinguish exclusion before testing, inability to compute an estimate, and failing a selection threshold. Keep the detailed accounting here.
- **methods_summary** Explain the choices that produced the reported comparison or ordering. Connect the actual model, root, projection or reference to what it measures. Include settings that determine the result or how it can be read.
- **key_findings** Use one paragraph per distinct finding. Extend the abstract with the most informative contrast, example or exception. Cite a saved worksheet and row for estimates when available and the numbered figure for the visible pattern. Put estimates and their recorded intervals or standard errors together. Link adjusted P values to the scope of correction. Keep exact tallies and thresholds and round descriptive measures where the extra digits add no information.
- **limitations** Use one short paragraph. Explain the one or two design or measurement limits that could change the answer and the comparison each affects.
- **reader_cautions** Give one practical use or follow-up check in a sentence. Name the quantity or pattern it would test.

Use verbs such as increased, overlapped, and contained. Put a caveat beside the point it qualifies and keep it there. Use the body to develop the scientific meaning of the evidence. Keep the narrative focused on the question, the data and the result.

## Evidence by analysis type

Count samples using their recorded identifiers, and count donors using the linked donor labels or documented pairing records. A library count requires its own evidence, such as distinct library identifiers or an explicit count for the selected material. A `library_size` field gives an observation's count total. Use the recorded unit consistently in the text and figure reading, including the quality-control section. When only sample and donor counts are documented, use those counts to describe the design and proceed to the findings.

### Bulk RNA-seq

Name the numerator, reference condition, and pairing unit. For a paired contrast, give the number of complete pairs and use the paired directions and range to show what repeats and what varies. Explain representative features that answer the question. Bind each feature's direction, scale, precision, and adjusted P value to its own comparison row and cite only a figure that represents that feature. Pair-level trends come from linked observations. A condition-grouped plot shows distributions.

Report the positive and negative effect counts among features meeting the recorded selection criteria. Keep total RNA output, a feature's model estimate, and its observed within-pair range distinct. Give the original fitted estimate and tested population when alternative thresholds change list membership. Read a PCA axis as a component of variation and use its recorded percent variance when relevant.

### Single-cell

Describe composition using the observed cell counts and denominators by group or library. Connect abundance claims to the level at which units were sampled. For a fitted trajectory, give the root and the one ordering, overlap, or gap that addresses the question on each relevant lineage. Keep relative pseudotime within its own lineage. Interpret a fitting weight as support for the fit. Explain any shared coverage when it changes the ordering.

Distinguish all imported cells from the selected cells and from cells covered by each lineage, using the linked selection and trajectory rows. Use an explicit library-to-sample or library-to-donor link in the registration when cell-level labels are blank. With multiple input libraries, use verified cell links to attribute branch coverage, and keep unassigned labels separate from uncovered cells. Distinct cell counts do not establish elapsed time, fate, or independent replication.

### Spatial

When asked for all cluster sizes, give each cluster, its spot count, the common denominator and the tissue map's number. Then explain what the map adds to those counts, such as different locations, intermixing or the size of a connected region. If the question depends on contiguity, use the supplied adjacency definition and saved comparison. Read an embedding as expression similarity. Scope the tissue map to the sampled section and state anatomical or cross-section claims only when linked evidence supports them.

Link a feature map to the row for that exact feature identifier. State the saved contrast, reference and scale beside its location on the map. Explain which spots received quality flags and how they entered the reported clustering. When suggesting a sensitivity check, name the comparison it would require.

## Numbered figures

Give each figure a distinct contribution to the report. Read its axes, marks and units succinctly, report the visible comparison, and explain how it helps answer the question. A quality plot can explain a data decision and a replot can show a different view of the same result. Place the specific scope of the display in its limitations field. Use short complete sentences in these fields and avoid repeating the report's main caveat or reproducing a table in prose.

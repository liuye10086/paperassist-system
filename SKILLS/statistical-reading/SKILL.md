---
name: statistical-reading
description: Explain a fixed statistical figure using its verified facts, method and evidence references.
metadata:
  category: analysis
  version: "1.2.4"
---

Give each section a distinct job. Use the required references once per section, reading each expanded text as part of the sentence. Keep literal field names, units, counts and statistical labels in their placeholders. Use complete sentences with verbs that describe the specific comparison or procedure.

- **purpose** Put the scientific comparison or descriptive question in one sentence, with the plotted scope and figure type.
- **data** Describe the unit that supplies a record and how records became plotted marks. If both the analysis and display counts are supplied, say which inclusion rules each count reflects. Keep any recorded design status with the relevant units.
- **methods** Explain how the saved order, grouping, reference or denominator produced the displayed comparison. Tie the handling of missing records or a design assumption to its step in the procedure.
- **results** Start with what differs, how it differs, or what the estimate means. For estimates, put the direction, scale and supplied uncertainty beside the bound quantity. When an estimate or interval is unavailable, give its recorded status. Refer to the applicable plotted series, summaries and parameters where they support the finding.
- **interpretation** State what judgment follows from the observed magnitude, uncertainty or spread. Explain how an applicable difference in analysis populations, missingness, design or diagnostics changes that judgment. Combine related limitations while retaining their required references.
- **paper_text** Write a short, standalone manuscript paragraph. Begin with the finding and integrate the minimum comparison, observation unit, method and estimate needed to understand it. Place the main scientific boundary in one sentence using its reference. Leave inventories, repeated caveats and verification notes in the other sections.

For ROC, explain rank discrimination under the declared direction. Use the supplied interval to tell the reader how precisely discrimination was estimated. Compare the practical effect of the observed cutoffs on detection and false alarms. State what information a real threshold decision would require. Integrate each `roc.*` clause without restating its result.

For a logistic forest plot, lead with the predictor that answers the question. Link its coefficient reference to a named change in the predictor and to modeled event odds, conditional on the other predictors when applicable. Use the fitted outcome coding when the original event label is unavailable. Read the saved interval relative to equal odds and explain whether the range resolves the direction or leaves substantially different effect sizes plausible. Keep modeled odds and absolute event probability distinct. Describe the intercept only if baseline odds help explain the comparison.

For a descriptive line, base a change on the confirmed order and plotted records. Attribute a pattern to individual trajectories only when the saved links and analysis support that interpretation. In English the variable scope reads as the vertical field by the horizontal field, and the record phrases already carry the observation unit.

# Rules to tests: how reliably LLMs extract business rules from sessions and generate tests from approved rules (state as of Dec 2026)

Method note: about 17 searches and fetches. Several figures come from arXiv abstract pages or search snippets, not full-text reads. These are marked "(abstract)" or "(snippet)". Treat snippet-only numbers as needing a check before external use. Dates are arXiv submission or publication dates.

## 1. Rule and requirement extraction from GUI traces, sessions, logs and documents: reported accuracy and hallucination

### Takeaway
No peer-reviewed or arXiv study found measures what the proposed pipeline does: business-rule extraction from *recorded human sessions plus spoken narration*, with precision and recall. The nearest evidence comes from (a) LLM feature inference over web UIs and agent exploration traces, and (b) rule extraction from text (API docs, process documents, legacy code). On well-written text, precision is high (around 90-97%). Recall varies widely (about 60-94%) depending on the task. Nothing transfers directly to "rules inferred from one observed session".

### Cited Findings
- **Feature inference from web UI actions.** AutoE2E (UBC; arXiv Aug 2024, ICSE 2025) infers an app's features from the actions it observes. It ranks candidate features with a likelihood system based on how often actions occur. It reports 79% feature coverage, 558% above Crawljax and 731% above the BrowserGym LLM-agent baseline — [AutoE2E arXiv 2408.01894](https://arxiv.org/abs/2408.01894v2); [ICSE 2025 listing](https://conf.researchr.org/details/icse-2025/icse-2025-research-track/61/Feature-Driven-End-To-End-Test-Generation)
- VISCA (arXiv Jun 2025) criticises AutoE2E for using only the HTML of single actions as context. With wider context it reports 92% average feature coverage, 16% above the leading feature-driven baseline — [VISCA arXiv 2506.04161](https://arxiv.org/html/2506.04161v1) (snippet)
- **Requirements checked against GUI traces.** GUISpector (arXiv Oct 2025) is a multimodal-LLM agent. It explores GUI prototypes, extracts summaries from its trajectories, and classifies natural-language requirements as met, partially met or unmet. It reports precision, recall and F1. The traces are agent-generated, not recorded human sessions — [GUISpector arXiv 2510.04791](https://arxiv.org/pdf/2510.04791) (snippet; exact figures not retrieved)
- **Rule extraction from API documentation (closest analogue to "rules from network traffic plus docs").** RESTGPT (ICSE-NIER 2024; arXiv Dec 2023) ran on 9 REST services with 333 ground-truth rules. Rule extraction scored 97% precision, 92% recall and 94% F1. The NLP2REST baseline scored 79/91/85 with validation and 50/94/65 without. RESTGPT's value-generation accuracy was 72.68%, against 16.93% for ARTE — [RESTGPT, ar5iv 2312.00894](https://ar5iv.labs.arxiv.org/html/2312.00894)
- **Requirements from unstructured specifications.** An agentic formalisation pipeline (arXiv 2026) reports 90.7% precision and 94.2% recall for requirement extraction. A different measurement in the same paper gives 60.6% recall against ground truth — [arXiv 2604.18228](https://arxiv.org/pdf/2604.18228) (snippet)
- **Requirements from elicitation interviews,** the closest analogue to narration. GPT-4 reached 75% precision, 61.76% recall and 67.74% F1. DeepSeek-V3 scored lower — [WER 2025 paper](https://werpapers.dimap.ufrn.br/papers/WER2025/wer202511.pdf) (snippet). In other words, roughly 4 in 10 requirements stated in conversation were missed.
- A 2025 privacy-requirements study found GPT-4o more conservative than open models: higher precision, lower recall — (search summary; primary source not retrieved)
- **Business rules from process documents.** The BPRF benchmark (arXiv May 2025; v4 Jun 2026) has 50 documents and 326 labelled Condition-Action rules with sequential, conditional and parallel dependencies. The ExIde framework was evaluated on 12 LLMs. The abstract gives no numbers — [arXiv 2505.18542](https://arxiv.org/abs/2505.18542v1) (abstract)
- **Business rules from legacy code.** COBRAIN, an LLM tool, was compared with the rule-based COBREX on precision and recall against curated ground truth — [ACM DL](https://dl.acm.org/doi/10.1145/3756681.3756982) (snippet; numbers not retrieved). AgentModernize (arXiv May 2026) reports a behavioural specification graph with 92.3% mean recall and 90.2% precision. Its authors say the bottleneck is downstream generation, not extraction — [arXiv 2605.17535](https://arxiv.org/html/2605.17535) (snippet)
- A 2024 study of LLM documentation for legacy MUMPS and assembly code had experts grade it for hallucination. MUMPS output was "generally hallucination-free"; assembly was harder. No automated metric correlated strongly with quality — [arXiv 2411.14971](https://arxiv.org/html/2411.14971.pdf) (snippet)
- Banking COBOL retro-documentation work holds that hallucination is unacceptable for critical business logic. It pairs LLM-as-judge with human review — [ACM DL 10.1145/3786170.3788390](https://dl.acm.org/doi/10.1145/3786170.3788390) (snippet)
- Process-mining research uses LLMs to turn *expert text* into declarative rules that constrain discovery from event logs. No accuracy study was found for rules mined from logs alone — [arXiv 2510.07161](https://arxiv.org/abs/2510.07161v1) (snippet)

### Inferences
- Precision on *explicitly stated* rules (docs, API specs) is high. The pipeline's "stated by user" (narration) channel should land near interview-extraction performance: decent precision, recall around 60%. The SME review therefore has to look for *missing* rules as well as wrong ones.
- "AI-inferred" rules from observed behaviour have no published hallucination rate. Inferring a rule from one example is under-determined: for one session with one input, many rules fit. The precision figures above do not transfer to this channel.
- Network request/response capture is a richer and more structured source than DOM clicks. RESTGPT-style extraction of constraints (required fields, enums, ranges) from API payloads and schemas is the best-supported sub-task.

### Gaps
- No study found extracts rules from recorded *human* sessions plus speech, and none reports a hallucination rate for behaviour-inferred rules.
- No published hallucination rate was found for "AI-inferred" business rules as a category.
- Precision and recall figures for GUISpector, COBRAIN and BPRF/ExIde were not retrieved (abstract or snippet only).

## 2. LLM test generation from requirements and rules: quality, coverage, negative, boundary, RBAC and security

### Takeaway
LLMs produce plausible positive tests well. Recall against human-written reference suites varies widely by domain (0.81 vs 0.37 in one industry study). Errors cluster in *negative* cases. Systematic reviews (2026) find no approach that handles hallucination, traceability and evaluation together. For access control and security, the strong 2025-2026 results pair LLMs with structured oracles or verifiers. Plain LLM prompting does poorly.

### Cited Findings
- **Industry study,** Masuda et al. (arXiv Oct 2025). Prompt-only, no RAG: the LLM first picks test-design techniques from the requirement document, then generates high-level tests per technique. Macro-recall against reference tests was **0.81 on Bluetooth and 0.37 on Mozilla** — [arXiv 2510.03641](https://arxiv.org/abs/2510.03641) (abstract)
- **Negative tests are the weak point.** Cunha and Macedo (arXiv Oct 2025, rev. Feb 2026) asked GPT-5 for positive and negative tests across 43 requirements. **13 of the 14 tests that disagreed with the oracle were negative.** GPT-5 was otherwise "quite effective" and caught many human-written specification errors — [arXiv 2510.23350](https://arxiv.org/pdf/2510.23350) (abstract plus snippet)
- A 2026 survey cites an earlier study with "substantially lower correctness for negative requirements than positive ones". It flags hallucinated test cases as a major open challenge — [arXiv 2606.06563](https://arxiv.org/pdf/2606.06563) (snippet)
- **Systematic review** (Folorunsho and Reza, Jun 2026; 21 primary studies). "No existing approach simultaneously satisfies six key quality dimensions": automation, ambiguity handling, domain applicability, traceability, evaluation thoroughness and hallucination control. Open problems: hallucination, traceability, sensitivity to requirement complexity, compliance — [arXiv 2606.06563](https://arxiv.org/abs/2606.06563) (abstract)
- **Narrative survey** (Liang et al., Oct 2026; 95 source records to Sep 2026). It separates coverage, agreement with a reference program and detection of requirement violations as different kinds of evidence. It notes execution feedback improves executability but can compromise oracle independence, and that "specification provenance" matters — [arXiv 2610.05001](https://arxiv.org/abs/2610.05001) (abstract)
- **Boundary values:** an arXiv May 2025 study builds LLM unit tests on equivalence partitions and boundary values from code plus requirements — [arXiv 2505.09830](https://www.arxiv.org/pdf/2505.09830) (snippet)
- **Use-case to test:** LLMCFG-TGen (arXiv Dec 2025) has the LLM produce a control-flow graph from use cases, then derives tests from the graph. This is a hybrid LLM-to-model-to-deterministic approach — [arXiv 2512.06401](https://arxiv.org/pdf/2512.06401) (title/snippet)
- **Compliance tests:** explicating tacit regulatory knowledge, then auto-formalising requirements before generating tests (arXiv Jan 2026) — [arXiv 2601.09762](https://arxiv.org/pdf/2601.09762) (title)
- **API level:** LlamaRestTest (arXiv Jan 2025) is a fine-tuned, quantized Llama3-8B tested on 12 real services. It beat state-of-the-art tools, including RESTGPT-enhanced specs, on code coverage and server-error detection — [arXiv 2501.08598](https://arxiv.org/html/2501.08598v1) (snippet). AutoRestTest (multi-agent RL) and LogiAgent are other current baselines — (snippet via search)
- **Access control (RBAC/BOLA/BFLA):**
  - ABSENTIA (arXiv Oct 2026) uses LLM agents to audit backend code for authorization flaws, with BAC-Bench of 30 advisories plus fixes. It recalls 19 (17 under paired credit); an LLM verifier confirms 51% of its findings. CodeQL and Semgrep recall none, and an *unstructured* agent on the same model recalls 3 — [arXiv 2610.00977](https://arxiv.org/abs/2610.00977) (snippet)
  - BACFuzz (arXiv Jul 2025) is a gray-box fuzzer for PHP. It uses LLM-guided parameter selection, runtime feedback and SQL-based oracles for silent BOLA/BFLA flaws — [arXiv 2507.15984](https://arxiv.org/html/2507.15984)
  - Neuro-symbolic FLINT (arXiv Nov 2026) separates the LLM's proposed finding from the final verdict to cut false positives — [arXiv 2611.27270](https://arxiv.org/pdf/2611.27270) (snippet)
  - Black-box semantic-effect oracles (Ichnia, Dec 2026) and cross-evidence authorization-state learning for BOLA (Nov 2026) — [arXiv 2612.03182](https://arxiv.org/pdf/2612.03182); [arXiv 2611.00738](https://arxiv.org/pdf/2611.00738) (titles only)
  - A secondary summary says OWASP 2025 ranks broken access control as the top web risk — [nhimg.org](https://nhimg.org/articles/llms-are-changing-how-teams-find-business-logic-vulnerabilities/) (secondary; verify against OWASP Top 10 2025)

### Inferences
- Generate positive functional scenarios with the LLM. For negative, boundary and RBAC cases, have the LLM propose *parameters* (fields, partitions, roles, resources), then expand them deterministically (see section 5). Negative-case generation is where LLM errors concentrate.
- The ABSENTIA result (19 vs 3 for an unstructured agent on the same model) is strong evidence that structure and verification matter more than the model. This supports the "no fine-tuning, structure plus context" claim for security scenarios.
- A security or RBAC test needs a clear oracle: which response codes or data count as "denied". The approved rule must state this explicitly, or the test cannot be judged.

### Gaps
- No benchmark was found for LLM-generated *RBAC matrix* tests from approved rules.
- Per-category (negative, boundary) correctness rates across several studies were not retrieved.

## 3. Human-in-the-loop review: provenance, confidence, clarifying questions, approval gates

### Takeaway
Evidence supports targeted clarifying questions driven by disagreement between candidates. ClarifyGPT raised GPT-4 Pass@1 from 70.96% to 80.80%. Reviews of the field rank traceability and hallucination control as the main unsolved dimensions. No study was found that evaluates provenance tags (observed, stated, inferred, unverified) for rules specifically. That design is plausible but unvalidated.

### Cited Findings
- ClarifyGPT (FSE 2024) generates several candidate solutions. If they disagree on test inputs, it flags the requirement as ambiguous and asks targeted questions. GPT-4 Pass@1 on MBPP-sanitized rose from 70.96% to 80.80%; a 10-person human study showed up to 16.83% relative gain. Its overhead is high and question-generation examples are hand-crafted — [arXiv 2310.10996](https://arxiv.org/abs/2310.10996v1); [hallucination survey arXiv 2504.20799](https://arxiv.org/pdf/2504.20799)
- ClarifyCodeBench (arXiv Jul 2026) benchmarks whether models ask one clarifying question per turn or proceed — [arXiv 2607.00711](https://arxiv.org/pdf/2607.00711) (title/snippet)
- The 2026 systematic review lists traceability and hallucination control among six dimensions that no current approach fully meets — [arXiv 2606.06563](https://arxiv.org/abs/2606.06563)
- The 2026 narrative survey highlights "specification provenance" as necessary for valid comparison of test evidence — [arXiv 2610.05001](https://arxiv.org/abs/2610.05001)
- Banking COBOL work and the MUMPS study both rely on expert or SME review as the final arbiter. The MUMPS study found no automated metric tracks quality well — [ACM DL](https://dl.acm.org/doi/10.1145/3786170.3788390); [arXiv 2411.14971](https://arxiv.org/html/2411.14971.pdf)
- A practitioner pipeline (Sogeti, Sep 2025) separates agents for decision-table construction, consistency checking, de-duplication and test generation "to prevent error propagation" — [Sogeti Labs](https://labs.sogeti.com/?p=973258) (practitioner blog, not peer reviewed)

### Inferences
- ClarifyGPT's disagreement signal suits the pipeline. Extract rules several times, or with several prompts. Where the extractions disagree, generate a clarifying question for the SME, not a rule.
- Enforce the approval gate in data, not in prompts. Test generation should read only rows with `status = approved`. "AI-inferred" and "unverified" rules should be structurally ineligible, for example through a database constraint or view. This follows the project's own "access rules live in the database" principle.
- Make provenance carry *evidence links* (session ID, timestamp, request ID, transcript span), not just a label. Then the SME can verify a rule in one click, and traceability, the gap both surveys name, comes built in.

### Gaps
- No empirical study was found on provenance tagging or confidence display for LLM-extracted rules, or on active-learning question selection for SMEs.
- No data was found on SME review time per rule or on correction rates.

## 4. Structured knowledge vs RAG/pgvector vs fine-tuning for per-application memory; versioning and drift

### Takeaway
For per-app knowledge (hundreds of rules), evidence favours structured records plus putting the whole relevant slice in context over fine-tuning. Anthropic's guidance says a knowledge base under about 200k tokens can go straight into the prompt. RAG beats unsupervised fine-tuning for injecting new facts. pgvector becomes useful only when the per-app corpus (rules plus session evidence plus transcripts) outgrows the context budget, or for "find similar rule or duplicate" lookups.

### Cited Findings
- Anthropic, "Contextual Retrieval" (19 Sep 2024): "If your knowledge base is smaller than 200,000 tokens (about 500 pages of material)" you can skip RAG and include it all in the prompt. Prompt caching cuts latency by more than 2x and cost by up to 90%. When retrieval is needed: contextual embeddings cut top-20 retrieval failure by 35% (5.7% to 3.7%); adding contextual BM25 cuts it by 49% (to 2.9%); adding reranking cuts it by 67% (to 1.9%) — [Anthropic](https://www.anthropic.com/news/contextual-retrieval)
- Ovadia et al., "Fine-Tuning or Retrieval?" (arXiv Dec 2023; EMNLP 2024): RAG consistently beats unsupervised fine-tuning for knowledge injection, on facts seen in training and on new facts. LLMs struggle to learn new facts through fine-tuning unless they see many paraphrases — [arXiv 2312.05934](https://arxiv.org/abs/2312.05934); [ACL Anthology](https://aclanthology.org/2024.emnlp-main.15)
- Masuda et al. deliberately avoided RAG and used prompting alone, with reasonable recall on one dataset — [arXiv 2510.03641](https://arxiv.org/abs/2510.03641)
- The 2026 narrative survey lists test maintenance as an open research agenda item — [arXiv 2610.05001](https://arxiv.org/abs/2610.05001)

### Inferences
- Rough size: if a rule averages 50-150 tokens, 1,000 approved rules is about 50k-150k tokens. That fits inside the 200k threshold, especially when scoped by feature or flow. pgvector is not needed at the outset. Relational filtering by app, feature, role and entity plus full-text search covers most retrieval. Add pgvector for semantic de-duplication ("is this new rule the same as rule 42?") and for searching raw session or transcript evidence.
- Fine-tuning is unjustified for this use. Facts change per app and per release, and the fine-tuning evidence shows poor injection of new facts and no provenance.
- Versioning: store rules as immutable versions (rule_id, version, valid_from, superseded_by, source_session_ids, app_build or version). Record test-to-rule-version links so a changed rule marks its tests stale. Drift detection: when a new session contradicts an approved rule (for example, a field that was required is now optional), raise a "rule conflict" item for the SME instead of silently updating.

### Gaps
- No published data was found on the typical size of per-application business-rule knowledge bases.
- No empirical study was found on knowledge drift for LLM-maintained application rule bases.

## 5. Model-based testing, decision tables and RBAC matrices combined with LLMs (deterministic expansion)

### Takeaway
The strongest pattern in recent work is hybrid. The LLM produces a *model* (control-flow graph, CTD parameters and values, decision table, input partitions, authorization facts). Deterministic algorithms then enumerate the tests (pairwise or covering arrays, table rows, role × resource × action matrices). This bounds hallucination to the model, which a human can review, and makes coverage measurable.

### Cited Findings
- IBM Research (IWCT 2025): LLMs can generate a base combinatorial test design (CTD) model of parameters, values and constraints, which CTD tooling then expands — [IBM Research](https://research.ibm.com/publications/combinatorial-test-design-model-creation-using-large-language-models) (abstract-level)
- LLMCFG-TGen (Dec 2025): an LLM-generated control-flow graph from use cases, followed by systematic path-based test derivation — [arXiv 2512.06401](https://arxiv.org/pdf/2512.06401)
- BosqTGen (arXiv Oct 2025): the LLM partitions API input domains into strata, then combinatorial sampling runs over the strata — [arXiv 2510.19777](https://arxiv.org/html/2510.19777v1) (snippet)
- DMN decision tables: "out-of-the-box" LLM generation fails in about 4.5% of cases from semantic drift and structural hallucination, checked against static benchmarks — [CSIT journal](https://csitjournal.khmnu.edu.ua/index.php/csit/article/download/486/317/1583) (snippet; smaller venue)
- Sogeti practitioner pipeline: decision table, then consistency check, then de-duplication, then tests. Its authors note that generating combinations is easy, while finding *impossible* combinations needs logical evaluation — [Sogeti Labs](https://labs.sogeti.com/?p=973258); [Sogeti](https://www.sogeti.se/?p=858719) (practitioner)
- Access control: the strong systems (FLINT, BACFuzz, ABSENTIA) all use symbolic or runtime oracles to judge LLM proposals — [arXiv 2611.27270](https://arxiv.org/pdf/2611.27270); [arXiv 2507.15984](https://arxiv.org/html/2507.15984); [arXiv 2610.00977](https://arxiv.org/abs/2610.00977)

### Inferences
- Suggested split:
  - Approved rules become typed records: field constraints, state transitions, role permissions.
  - Code, not the LLM, enumerates negative and boundary values (min-1, min, max, max+1, empty, wrong type), pairwise combinations and the full role × endpoint × action matrix, including "deny" cells.
  - The LLM writes readable scenario text and step bindings.
- The RBAC matrix should be fully enumerated, not sampled. Unknown cells (no approved rule) should appear as "unspecified, ask the SME", not be guessed. This turns a hallucination risk into a review item.

### Gaps
- No empirical comparison was found between pure-LLM and LLM-model-plus-deterministic-expansion test quality on the same subject.

## 6. Known failure modes

### Takeaway
The documented failure modes map closely to the proposal's risks: low recall of stated requirements, weak negative cases, context that is too local (single-page HTML), hallucinated tests and missing traceability. Rules over-generalised from a single happy-path session, and UI state mistaken for business rules, are not measured anywhere found. They follow directly from how feature inference works.

### Cited Findings
- Local context limits inference. VISCA reports that AutoE2E's single-action HTML context limits feature inference; wider context raised coverage from 79% to 92% — [arXiv 2506.04161](https://arxiv.org/html/2506.04161v1)
- AutoE2E ranks features by how often they appear in observed actions. Rare paths (errors, edge cases) are therefore ranked lower by construction — [arXiv 2408.01894](https://arxiv.org/html/2408.01894v1)
- Recall from conversation is about 62% (GPT-4, interviews) — [WER 2025](https://werpapers.dimap.ufrn.br/papers/WER2025/wer202511.pdf)
- Negative-test errors: 13 of 14 oracle disagreements — [arXiv 2510.23350](https://arxiv.org/pdf/2510.23350)
- Domain sensitivity: recall of 0.81 vs 0.37 across two datasets with the same method — [arXiv 2510.03641](https://arxiv.org/abs/2510.03641)
- Hallucinated test cases and weak traceability are named open challenges — [arXiv 2606.06563](https://arxiv.org/abs/2606.06563)
- Execution feedback can quietly make generated oracles depend on current, possibly buggy, behaviour — [arXiv 2610.05001](https://arxiv.org/abs/2610.05001)
- Unstructured LLM agents miss most access-control flaws (3/30 vs 19/30 with structure) — [arXiv 2610.00977](https://arxiv.org/abs/2610.00977)

### Inferences
- **Single happy-path session.** One observed value yields an "observed instance", not a rule. Require that any constraint or prohibition be stated by the user, seen across 2 or more sessions with variation, or backed by an observed error response. Otherwise keep it "unverified".
- **UI state vs business rule.** A disabled button, a hidden menu or a client-side validation message is *presentation* evidence. The business rule is whatever the server enforces. Use captured network traffic to tell them apart: the client hides the action but the API accepts it, and that is itself an access-control finding.
- **Observed equals correct (oracle problem).** Recording the current app turns its bugs into "rules". Narration and the SME must confirm intent; the observed behaviour is a candidate only.
- **Stale knowledge.** Tie each rule to the app version and sessions it came from. Flag rules whose evidence predates the last release, and rules contradicted by newer sessions.
- **Data-dependent rules** (thresholds, per-tenant settings) can look universal from one tenant's sessions. Store scope (tenant, role, environment) on each rule.

### Gaps
- No quantitative study was found of over-generalisation from single sessions, or of UI-state vs business-rule confusion.
- No vendor engineering blog with measured accuracy for session-recording-to-test products was found within the search budget.

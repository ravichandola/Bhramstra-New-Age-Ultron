# Import test cases from an API file

Turn a Postman collection, a Swagger 2.0 file or an OpenAPI 3.x file (JSON or YAML) into draft test cases. They
are ordinary test cases: you review, edit, share, authorize and run them like the recorded ones.

Importing and generating send **no requests**; only [running a suite](./api-automation-design.md) does. The file is read on this computer.

## Use it

1. In the side panel open **Review** and press **Import API**.
2. Choose the file. The inventory lists every operation with method, path, folder or tag, saved examples and
   the values you will have to supply. Skipped and unsupported items are listed with their place in the file.
3. Tick the operations you want and press **Generate cases**.
4. Each case is marked **Ready** or **Needs review**. Open one to edit its title, request or expected result.
5. **Save drafts to Review**, or open **Export** to download the chosen cases as Markdown or JSON.
6. Review and authorize them as usual, then add them to a **manual suite** in the Test repository.

```mermaid
flowchart LR
  F["API file"] --> I["Inventory"] --> S["Select operations"] --> G["Generate cases"]
  G --> E["Review and edit"] --> Save["Drafts in Review"]
  E --> X["Markdown / JSON export"]
  Save --> A["Authorize"] --> M["Manual suite"]
```

## What gets generated

A scenario is generated only when the file gives what it needs.

| Scenario | Needs | Expected result |
| --- | --- | --- |
| Valid request | A saved example, or a schema | Lowest documented 2xx, its content type and schema |
| Saved Postman example | A saved response | The example's status and content type |
| Missing required query parameter or body field | `required` | The documented 400 or 422 |
| Wrong type, format or enum value | `type`, `format`, `enum` | The documented 400 or 422 |
| Below, at and above a limit | `minimum`, `maximum`, `minLength`, `maxLength`, `minItems`, `maxItems` | Success inside the limit, 400 or 422 outside |

**Needs review** means something is unknown, and the case says what: an error response the file does not
document, an id nobody supplied, a schema in another file, a script that could not be read. No id, error
message or response field is made up.

Postman collections have no schema, so they give the valid request and the saved examples, not the
missing, type or boundary cases.

## Variables and credentials

`{{variables}}` stay as placeholders. Credentials are replaced by placeholders while the file is read, before
anything is shown, saved, logged or exported: by field name (`password`, `token`, `apiKey`, `Authorization`
and the like) and by shape (JWTs, common key formats, `Bearer` values, credentials inside URLs). Parse errors
give a line and column and never quote the file.

This is pattern matching. A secret in a field with an ordinary name and an ordinary-looking value is not
recognised, so look at the preview before sharing.

## Importing the same file again

A case's id comes from the source (Postman collection id, or the API title), the operation and the scenario.
Importing again only adds what is new.

```mermaid
flowchart TB
  C["Generated case"] --> K{"Id already saved?"}
  K -- no --> Add["Add as a draft"]
  K -- yes --> Same{"File says the same?"}
  Same -- yes --> Skip["Skip"]
  Same -- no --> Keep["Keep your case, report the change"]
```

To take the new version of a changed case, delete the saved one and import again. Renaming the API title, or a
Postman request or folder, makes new cases.

## Design

`src/apiImport` is pure: no storage, network, clock or randomness inside it (the caller passes the time).

```mermaid
flowchart LR
  subgraph UI["src/features/apiImport"]
    P["ApiImportPanel"] --> H["useApiImport"]
  end
  subgraph Core["src/apiImport"]
    Doc["document.ts<br/>parse"] --> Imp["importers/<br/>ApiSpecImporter"]
    Imp --> Inv["ApiInventory"]
    Inv --> Gen["generate/<br/>ScenarioRule"]
    Gen --> Ad["toTestCase.ts"]
    Sec["secrets.ts"] --> Imp
  end
  H --> Doc
  H --> Inv
  H --> Ad
  H --> Store["useTestCaseStore.addImported"]
  Store --> Plan["savePlan.ts"]
  Store --> DB[("testCases")]
```

```mermaid
classDiagram
  class ApiSpecImporter {
    <<interface>>
    accepts(document) boolean
    read(document) ApiInventory
  }
  class ScenarioRule {
    <<interface>>
    generate(context) ApiScenario[]
  }
  ApiSpecImporter <|.. openApiImporter
  ApiSpecImporter <|.. swaggerImporter
  ApiSpecImporter <|.. postmanImporter
  ScenarioRule <|.. happyPathRule
  ScenarioRule <|.. savedExampleRule
  ScenarioRule <|.. missingRequiredRule
  ScenarioRule <|.. invalidValueRule
  ScenarioRule <|.. boundaryRule
  class Dialect {
    <<interface>>
    body()
    response()
    parameterSchema()
  }
  openApiImporter --> Dialect
  swaggerImporter --> Dialect
```

```mermaid
sequenceDiagram
  actor Tester
  participant Panel as ApiImportPanel
  participant Core as src/apiImport
  participant Store as useTestCaseStore
  participant DB as IndexedDB
  Tester->>Panel: choose file
  Panel->>Core: importApiText(text)
  Core-->>Panel: inventory and issues
  Tester->>Panel: select operations
  Panel->>Core: generateCases(inventory, keys)
  Core-->>Panel: draft cases
  Tester->>Panel: edit and save
  Panel->>Store: addImported(cases)
  Store->>DB: read ids, add only new ones
  Store-->>Panel: added, unchanged, changed
```

| SOLID principle | Where |
| --- | --- |
| Single responsibility | Parsing, each format, each scenario kind, redaction, mapping and the duplicate check are separate modules; screens only draw |
| Open/closed | A new format is one `ApiSpecImporter` in `importers/registry.ts`; a new scenario kind is one `ScenarioRule` in `DEFAULT_RULES` |
| Liskov substitution | The registry and generator treat every implementation alike, with no checks on which one it is |
| Interface segregation | Importers have two methods, rules one; Swagger/OpenAPI differences sit in a small `Dialect` |
| Dependency inversion | `importApiText` and `generateScenarios` take the importers and rules as arguments; the store depends on the pure `planSave` |

### Add a scenario kind

```ts
export const emptyStringRule: ScenarioRule = {
  generate: (context) => fieldsOf(context.operation).filter(/* … */).map(/* … */),
};
```

Add it to `DEFAULT_RULES` in `src/apiImport/generate/rules.ts`, and its name to `ScenarioKind`.

## Limits

- **To run them automatically**, use [API suites](./api-automation-design.md). The test cases themselves have
  no automated check: the recorded-browser automation suites and CI do not run them.
- External `$ref`s are not fetched. `oneOf`, `anyOf`, `not`, callbacks and webhooks are reported.
- Postman: only simple assertions are read (status, header, JSON, response time, one field equals a literal).
  Scripts with conditions or loops, pre-request scripts, file and GraphQL bodies are reported. Nothing is run.
- At most 5 MB, 500 operations and 60 cases per operation; body fields are followed 5 levels deep.
- No AI suggestions yet: generation is rule based only.

## Code and tests

| Path | Holds |
| --- | --- |
| `src/apiImport/` | Parsing, importers, rules, mapping, redaction, duplicate check |
| `src/features/apiImport/` | The import screens |
| `src/apiImport/__tests__/` | Fixtures (nested Postman collection, OpenAPI YAML) and core tests |
| `src/features/apiImport/__tests__/` | Import from the Review screen: save, re-import, no network |

Run them with `pnpm exec vitest run src/apiImport src/features/apiImport`.

# Modular Property System Design

## Goal

Refactor the browser application into focused native ES modules and add a project-wide property system inspired by Notion database properties. The application must remain portable to restricted company computers: it runs with a portable Node.js executable, uses no third-party packages, and requires no `npm install`.

IndexedDB remains the primary data store. Users can manually import and export complete `.vsm.json` backups from any folder available through the browser file picker.

## Constraints

- Use native browser APIs, native ES modules, and Node.js built-in modules only.
- Preserve the current `node server.mjs` startup flow.
- Preserve current project behavior and all existing tests during the refactor.
- Keep `core/` independent from the DOM, IndexedDB, and HTTP server.
- Treat existing IndexedDB project data as production data and migrate it without loss.
- Store attachment contents as IndexedDB `Blob` records.
- Include attachments as Base64 data in complete JSON exports so one file is portable.

## Architecture

### Bootstrap

`app.js` becomes a small composition root. It caches shared DOM references, creates the editor store and repositories, initializes feature modules, and starts the application. It must not contain feature rendering, pointer interaction, property editing, or persistence implementation.

### Editor Store

`editor/store.js` owns mutable application state:

- active project and graph
- selected nodes and edge
- viewport and view mode
- canvas interaction state
- table expansion state
- undo and redo history
- dirty and save status
- clipboard

All project mutations pass through a transaction API. A successful transaction:

1. validates and produces the next project state;
2. records one undo snapshot when requested;
3. clears redo history;
4. marks the project dirty;
5. notifies subscribed feature modules;
6. schedules persistence.

Failed mutations do not alter project state or history. Temporary pointer movement and viewport panning may update ephemeral store state without creating undo entries.

### Feature Modules

Feature code is grouped by user workflow:

- `features/library/`: project listing, search, create, delete, import, and export.
- `features/canvas/`: node and edge rendering, selection, drag, pan, zoom, connection, minimap, layout, and viewport behavior.
- `features/table/`: hierarchical process table, expansion state, and row selection.
- `features/inspector/`: dynamic node properties, edge editing, materials, quality controls, and attachment controls.
- `features/analysis/`: graph analysis presentation, warnings, and warning navigation.
- `features/properties/`: project-wide property definition management, ordering, validation, and migration previews.

Each feature receives explicit dependencies such as the store, repository, DOM elements, and shared formatters. Feature modules do not import mutable state from one another.

### Shared UI

`ui/` contains DOM lookup, safe HTML escaping, value formatting, reusable field rendering, modal helpers, and toast presentation. It contains no domain mutation rules.

### Domain Core

`core/` continues to provide immutable project operations, formulas, graph analysis, geometry, and table ordering. New property schema validation, value normalization, and JSON migration logic also live here because they are deterministic and independently testable.

## Persistence

### IndexedDB

IndexedDB is the source of truth for normal editing and the project library. The database contains:

- a `projects` store keyed by `project.id`;
- an `attachments` store keyed by attachment ID;
- indexes needed to list attachments by project ID.

Project autosave writes project metadata and property values. Attachment writes and project references are committed in coordinated IndexedDB transactions where the operation requires both.

### JSON Import and Export

Users select import files and export destinations through browser-native file operations. The application does not continuously synchronize an external folder.

A complete export contains:

- schema version;
- project, graphs, nodes, edges, preferences, and parameters;
- property definitions and people directory;
- attachment metadata;
- each attachment body encoded as Base64 with its MIME type.

Before export, the application calculates the estimated output size and warns when attachments make the file large.

Import performs full parsing and validation before changing IndexedDB. Attachment Base64 bodies are decoded to `Blob` objects, then the project and attachments are written as one logical import transaction. A validation or write failure leaves the existing project unchanged.

When an imported project ID already exists, the UI compares `updatedAt` and displays both timestamps. The user explicitly chooses to replace the local project or import a copy with a new project ID. No version is silently overwritten.

## Property Model

Every project owns one shared `propertyDefinitions` list. All process cards use the same definitions, while each node stores its own values.

Each definition includes:

- stable `id` and formula-safe `key`;
- `name`, `description`, and `group`;
- `type`;
- `required`, `active`, and `system`;
- `defaultValue`;
- display settings for card, table, and inspector;
- ordering information;
- type-specific configuration.

Supported types are:

- text
- number
- date
- checkbox
- select
- multi-select
- formula
- person
- URL
- attachment
- created time
- modified time

Number configuration supports unit, precision, minimum, and maximum. Select options have stable IDs, names, colors, and order. Person values reference entries in a project-local people directory and do not depend on corporate identity services.

Created and modified time properties are system-managed and read-only. Formula properties are read-only and use the existing safe formula parser. Formula dependencies are evaluated across property keys, and circular references are reported without executing arbitrary JavaScript.

### Built-in Properties

Existing basic, VSM, machine, and labor fields receive built-in property definitions. Built-in definitions are marked `system: true`; users may rename them, change units where compatible, reorder them, and change display settings, but may not delete them or change their underlying value type.

Materials and quality controls remain structured repeating records rather than scalar property values. Their section visibility and summary display are represented by system definitions, while their internal record schemas remain explicit.

### Custom Values

Nodes store custom property values in a map keyed by property definition ID. IDs are used for storage so renaming a key does not lose data. Formula evaluation builds a key-to-value view from active definitions.

Adding a property makes it immediately available to every card. Missing values resolve to the definition default without eagerly copying the default into every node.

Deleting a custom property is initially a soft delete by setting `active: false`. The UI shows the number of nodes with values before deactivation. A deactivated property and its values can be restored. Permanent deletion is excluded from the first implementation.

Changing a custom property's type requires a conversion preview over all populated values. The change proceeds only when every value converts safely. Otherwise, the UI reports the number of incompatible values and leaves the definition unchanged.

## Attachments

Attachment property values contain attachment IDs. Attachment records contain:

- attachment ID;
- project ID;
- original file name;
- MIME type;
- byte size;
- created and modified timestamps;
- `Blob` content.

Removing an attachment reference does not leave unreachable content indefinitely. The repository deletes an attachment when no node in the project references it.

The first implementation enforces configurable constants for maximum file size and maximum total attachment size per project. Capacity is checked before writing. Errors clearly distinguish application limits, browser quota errors, and unsupported files.

Downloaded or opened attachment URLs are created with `URL.createObjectURL` and revoked when no longer needed. URL properties allow only `http:` and `https:` protocols.

## Rendering and Interaction

The property manager provides definition creation, editing, ordering, activation, and display controls. Inspector controls are generated from definitions and grouped by definition group.

Card and table renderers read display settings instead of hard-coding a separate field list. Each surface limits visible properties to preserve readability, while the property manager controls ordering.

Input changes use the editor store transaction API. Debounced text entry creates one history entry for a burst of edits rather than one entry per keystroke. Attachment mutations, property definition changes, and type conversions each create a single undoable project transaction where practical; attachment Blob deletion is deferred until persistence confirms that the reference is no longer reachable.

## Error Handling

- Storage failures retain dirty state and show whether project metadata or attachments failed.
- Invalid imports identify schema, property, or attachment errors before writing.
- Unsupported future schema versions are rejected.
- Formula and visibility errors appear beside the field and in analysis warnings.
- Unsafe URLs are rejected during editing and import validation.
- Property type changes are blocked when existing data cannot be converted.
- A corrupt project in IndexedDB does not prevent other projects from loading; the library reports the affected project.

## Migration

The project schema version increases. During deserialization:

1. existing built-in fields are mapped to stable system property definitions;
2. `customFieldDefinitions` are converted to shared property definitions;
3. `customValues` keyed by legacy field keys are converted to values keyed by definition ID;
4. existing quality and transportation migrations continue to run;
5. missing people and attachment collections are initialized;
6. the migrated project is validated before it is returned.

Migration is deterministic and does not write until the user opens or imports the project successfully. The next normal autosave persists the upgraded schema.

## Testing

Existing tests remain green throughout the refactor. New tests cover:

- editor store transaction success and rollback;
- undo and redo boundaries;
- autosave scheduling;
- property definition validation and defaults;
- all supported property value types;
- type conversion previews;
- soft deletion and restoration;
- built-in property restrictions;
- formula dependencies and circular references;
- legacy project migration;
- attachment Blob persistence;
- Base64 export and import round trips;
- duplicate project import choices;
- invalid and oversized attachment handling;
- URL protocol validation;
- feature-level UI contracts for dynamic inspector, card, and table rendering.

`npm test` runs the Node test suite without package installation. `npm run check` performs syntax checks over every source module.

## Delivery Sequence

1. Introduce schema and property-domain tests.
2. Add the editor store and route existing mutations through transactions.
3. Split shared UI helpers and feature modules without changing behavior.
4. Add IndexedDB attachment storage and repository tests.
5. Add complete JSON attachment import and export.
6. Add property management and dynamic inspector rendering.
7. Convert card and table display settings to property definitions.
8. Run migration, regression, and manual browser verification.

Each stage must leave the application runnable and the test suite passing.

# Find UI building blocks

Open [the offline catalog](catalog.html) in a browser. Search names, paths, signatures, props, and descriptions. Filter by category to narrow the results. Expand an entry to inspect its API, literal prop values, local type definitions, and examples. Follow the source link before reuse, especially when the purpose is marked as inferred.

Start with **Design system / core** for layout and basic controls. Use **Shared patterns** for app-wide compositions. **Feature-specific** entries belong to their feature and can depend on its state and assumptions. **Route screens** are Expo Router entry points. Hooks and utilities have their own filters; inspect their source and imports to decide whether they fit your caller.

The catalog scans exported route defaults in `app/`, exported components in the UI, context, and navigation folders, exported `use*` hooks throughout `src/`, and callable helpers in shared utility and UI feature folders. Barrel exports point to their defining source, while route screens keep their route path. Tests and stories are excluded. The catalog does not index domain rules, persistence, or service APIs. A feature-specific component or helper can depend on its feature's state and services. Inclusion does not make it a stable public API or safe to reuse elsewhere.

The TypeScript compiler supplies exported signatures and resolved property types. The catalog includes project-local type definitions that the compiler can trace. Dependency types remain named references. Literal values show the compiler-resolved members of a prop union. Some signatures contain `any` from source or dependency types. The catalog shows whether a purpose comes from source documentation, reviewed metadata, a curated note, or an inference from the symbol name and folder. Verify inferred purposes in source. Read the implementation for behavior and side effects.

## Use common building blocks

Use `Stack`, `Inline`, and `Box` for layout before writing a custom container:

```tsx
import { Box, Stack } from '@/src/design-system';
import { AppButton, AppText } from '@/src/components/core';

<Box padding="md">
  <Stack gap="sm">
    <AppText variant="heading">Account</AppText>
    <AppButton onPress={handleSave}>Save</AppButton>
  </Stack>
</Box>
```

Use a shared hook or helper when its state model matches your feature. For example, `useDateRangeFilter` owns date-range state and month navigation. `formatDate` formats a date for display. Check the catalog signatures and source before adding another implementation.

## Describe new exports

Add a JSDoc description to a new export when you can. For reviewed descriptions that need separate metadata, add an entry to a JSON file in `metadata/`. Use the catalog id as the key:

```json
{
  "src/features/people/components/PersonCard.tsx#PersonCard": {
    "purpose": "Shows a person's avatar, name, metadata badges, and balance in a card that opens their details."
  }
}
```

Regenerate the catalog after changing source or metadata. The generator rejects duplicate metadata ids and ids that no longer match a catalog entry.

After changing exports or types, regenerate the catalog from the repository root:

```sh
bun run docs:component-catalog
```

The generator uses the installed TypeScript package and writes `docs/components/catalog.html`. Commit the generated file with changes to the generator or cataloged APIs.

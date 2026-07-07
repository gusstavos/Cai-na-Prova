---
name: Orval query hook options require queryKey
description: Why passing { query: { enabled } } to a generated useGetX hook fails TS unless you also pass queryKey.
---

# Orval-generated query hooks need an explicit queryKey when you pass query options

In this contract-first repo, Orval generates React Query hooks (`useGetX`) whose
options param types `query` as a **non-`Partial`** `UseQueryOptions<...>`. So the
moment you pass any `query` object (e.g. just `{ enabled: ... }`), TypeScript
requires the full shape and errors with `Property 'queryKey' is missing`.

**Rule:** when you need `enabled` (or any other query option), also pass
`queryKey` built from the generated key helper:

```ts
const q = useGetStudentRating(id ?? "", {
  query: {
    queryKey: getGetStudentRatingQueryKey(id ?? ""),
    enabled: !!id && isParent,
  },
});
```

**Why:** the generated options type is not `Partial`, so a partial `query`
object is a type error — unlike most hand-rolled wrappers where `enabled` alone
is fine.

**How to apply:** if you call a generated `useGetX` with NO options object, you
need nothing extra (the generated code injects queryKey + a default `enabled`
for path-param hooks). Only when you pass `query: {...}` must you also import and
pass `getGetXQueryKey(...)`. Both the key helper and the hook are exported from
`@workspace/api-client-react`.

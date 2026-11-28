import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createDimension,
  createScoringRule,
  deleteDimension,
  replaceOptionScores,
  updateDimension,
  updateScoringRule,
} from "../../../api/endpoints/instruments";
import type {
  DimensionPatchPayload,
  DimensionPayload,
  OptionScoresPayload,
  ScoringRulePayload,
} from "../../../api/schemas/instruments";
import { createAccountScopedMutation, isScopeCurrent } from "../../accountScopedMutation";
import {
  dimensionsQuery,
  instrumentKeys,
  optionScoresQuery,
  scoringRulesQuery,
} from "../queries";

const scoped = createAccountScopedMutation();

export interface UpdateDimensionVariables {
  dimensionId: number;
  payload: DimensionPatchPayload;
}

export interface UpdateScoringRuleVariables {
  ruleId: number;
  payload: ScoringRulePayload;
}

export function useDimensions(versionId: number) {
  return useQuery(dimensionsQuery(versionId));
}

export function useCreateDimension(versionId: number) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: (payload: DimensionPayload, ctx) => {
      scoped.guard(ctx);
      return createDimension(versionId, payload);
    },
    onSuccess: (_data, _vars, context) => {
      if (!isScopeCurrent(context)) return;
      void qc.invalidateQueries({ queryKey: instrumentKeys.dimensions(versionId) });
    },
  });
}

export function useUpdateDimension(versionId: number) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: ({ dimensionId, payload }: UpdateDimensionVariables, ctx) => {
      scoped.guard(ctx);
      return updateDimension(dimensionId, payload);
    },
    onSuccess: (_data, _vars, context) => {
      if (!isScopeCurrent(context)) return;
      void qc.invalidateQueries({ queryKey: instrumentKeys.dimensions(versionId) });
    },
  });
}

export function useDeleteDimension(versionId: number) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: (dimensionId: number, ctx) => {
      scoped.guard(ctx);
      return deleteDimension(dimensionId);
    },
    onSuccess: (_data, _vars, context) => {
      if (!isScopeCurrent(context)) return;
      void qc.invalidateQueries({ queryKey: instrumentKeys.dimensions(versionId) });
    },
  });
}

export function useSubtestScoringRules(subtestId: number | null) {
  return useQuery({
    ...scoringRulesQuery(subtestId ?? 0),
    enabled: subtestId !== null,
  });
}

export function useCreateScoringRule(subtestId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: (payload: ScoringRulePayload, ctx) => {
      scoped.guard(ctx);
      if (subtestId === null) {
        throw new Error("El subtest debe estar guardado para crear reglas de calificación.");
      }
      return createScoringRule(subtestId, payload);
    },
    onSuccess: (_data, _vars, context) => {
      if (!isScopeCurrent(context) || subtestId === null) return;
      void qc.invalidateQueries({ queryKey: instrumentKeys.scoringRules(subtestId) });
    },
  });
}

export function useUpdateScoringRule(subtestId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: ({ ruleId, payload }: UpdateScoringRuleVariables, ctx) => {
      scoped.guard(ctx);
      return updateScoringRule(ruleId, payload);
    },
    onSuccess: (_data, _vars, context) => {
      if (!isScopeCurrent(context) || subtestId === null) return;
      void qc.invalidateQueries({ queryKey: instrumentKeys.scoringRules(subtestId) });
    },
  });
}

export function useOptionScores(ruleId: number | null) {
  return useQuery({
    ...optionScoresQuery(ruleId ?? 0),
    enabled: ruleId !== null,
  });
}

export function useReplaceOptionScores(ruleId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    onMutate: scoped.onMutate,
    mutationFn: (payload: OptionScoresPayload, ctx) => {
      scoped.guard(ctx);
      if (ruleId === null) {
        throw new Error("Selecciona una regla de matriz antes de guardar.");
      }
      return replaceOptionScores(ruleId, payload);
    },
    onSuccess: (data, _vars, context) => {
      if (!isScopeCurrent(context) || ruleId === null) return;
      // El PUT devuelve el conjunto completo: se escribe en caché antes de habilitar otra
      // edición, para que un segundo guardado no parta de filas viejas y borre las nuevas.
      qc.setQueryData(instrumentKeys.optionScores(ruleId), data);
      void qc.invalidateQueries({ queryKey: instrumentKeys.optionScores(ruleId) });
    },
  });
}

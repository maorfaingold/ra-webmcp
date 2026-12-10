import { getModelContext, registerTool } from '@ra-webmcp/core';
import {
  useAuthProvider,
  useGetResourceLabel,
  useRecordContext,
  useResourceContext,
  useTranslate,
} from 'ra-core';
import { useEffect, useLayoutEffect, useRef, type ReactElement } from 'react';
import {
  useFormContext,
  useFormState,
  type Control,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form';

import { resolveMaxBytes, resolveResources, resolveSensitiveMatcher } from './config.js';
import {
  getAgentConfig,
  publishPageTools,
  setFormDirty,
  useAgentConfigVersion,
} from './configStore.js';
import { discoverFormFields, isInputVisible } from './formFields.js';
import { prepareFormTools, type FormToolDeps } from './formTools.js';
import { canAccessWith, reportProblem, resourceLabel } from './shared.js';

/** react-hook-form's registry of mounted inputs: typed in `Control`, though underscored. */
interface ControlNames {
  _names: { mount: Set<string>; disabled: Set<string>; array: Set<string> };
}

/**
 * Registers the WebMCP tool `form_fill` for the react-admin form it's in
 * (`<SimpleForm>`, `<TabbedForm>`, `<Form>`): the agent fills inputs, and the
 * user reviews the form and clicks Save. Nothing is ever saved by the tool.
 *
 * The tool exists only while the form is mounted, only while an
 * `<AgentTools>` is mounted whose config lists the resource with
 * `write: 'fill'` (or `'submit'`), and only if the user may `create` or
 * `edit` it (checked again on every call, with the record for edits).
 * Sensitive inputs (passwords and the like), inputs outside the config's
 * `fields`, disabled inputs and array inputs of objects can't be filled.
 *
 * It renders a hidden `<span>`, used to find the form's inputs in the page.
 * While the form has unsaved changes, the open tool refuses to navigate.
 */
export const AgentFormTools = (): ReactElement => {
  const form = useFormContext() as UseFormReturn<FieldValues> | null;
  const resource = useResourceContext();
  const record = useRecordContext();
  const translate = useTranslate();
  const authProvider = useAuthProvider();
  const getResourceLabel = useGetResourceLabel();
  const configVersion = useAgentConfigVersion();
  const anchor = useRef<HTMLSpanElement>(null);

  const latest = useRef({ form, record, translate, getResourceLabel });
  useLayoutEffect(() => {
    latest.current = { form, record, translate, getResourceLabel };
  });

  const control = form?.control;
  const recordId = record?.id;
  const mode = recordId !== undefined && recordId !== null ? 'edit' : 'create';

  useEffect(() => {
    const methods = latest.current.form;
    if (!methods || !control || !resource) return;
    const config = getAgentConfig();
    if (!config) return; // page tools need an <AgentTools> config
    const resourceConfig = resolveResources(config).find(
      (candidate) => candidate.name === resource,
    );
    if (!resourceConfig) return; // not in the allowlist
    if (resourceConfig.write !== 'fill' && resourceConfig.write !== 'submit') return; // read-only

    const controller = new AbortController();
    const { signal } = controller;
    const isSensitive = resolveSensitiveMatcher(config);
    const configured = resourceConfig.fields ? new Set(resourceConfig.fields) : undefined;
    const isAllowed = (name: string) => {
      const parts = name.split('.');
      if (name === 'id' || isSensitive(name) || parts.some(isSensitive)) return false;
      return !configured || configured.has(name) || configured.has(parts[0] ?? name);
    };
    const names = (control as unknown as ControlNames)._names;
    const formRoot = () => anchor.current?.closest('form') ?? anchor.current?.parentElement ?? null;
    const fields = discoverFormFields(
      {
        mounted: names.mount,
        disabled: names.disabled,
        arrays: names.array,
        getValue: (name): unknown => methods.getValues(name),
        root: formRoot(),
      },
      isAllowed,
    );

    const canAccess = canAccessWith(authProvider);
    const deps: FormToolDeps = {
      getForm: () => {
        const current = latest.current.form ?? methods;
        return {
          setValue: (name, value, options) => current.setValue(name, value, options),
          getValues: (name): unknown => current.getValues(name),
          trigger: (fieldNames) => current.trigger(fieldNames),
          getFieldState: (name) => current.getFieldState(name),
        };
      },
      getRecord: () => latest.current.record,
      canAccess,
      translate: (message, options) => latest.current.translate(message, options),
      isVisible: (name) => isInputVisible(formRoot(), name),
    };

    const register = async () => {
      const context = await getModelContext(
        config.polyfill === undefined ? {} : { polyfill: config.polyfill },
      );
      if (!context || signal.aborted) return;
      const currentRecord = mode === 'edit' ? latest.current.record : undefined;
      const allowed = await canAccess({
        action: mode,
        resource,
        ...(currentRecord ? { record: currentRecord } : {}),
        signal,
      });
      if (!allowed || signal.aborted) return;
      const tools = prepareFormTools(
        {
          resource: resourceConfig,
          label:
            resourceConfig.label ?? resourceLabel(latest.current.getResourceLabel, resource, 1),
          mode,
          fields,
          maxBytes: resolveMaxBytes(config),
          sensitiveFields: config.sensitiveFields ?? isSensitive,
        },
        deps,
      );
      for (const { tool, checkAccess } of tools) {
        const unregister = registerTool(context, tool, {
          signal,
          checkAccess,
          resource,
          onToolCall: (event) => getAgentConfig()?.onToolCall?.(event),
          ...(config.exposedTo ? { exposedTo: config.exposedTo } : {}),
        });
        unregister.ready.catch((error: unknown) => {
          if (!signal.aborted) reportProblem(error);
        });
      }
      // For the open tool, which can fill this form right after opening it.
      const withdraw = publishPageTools({
        resource,
        page: mode,
        ...(mode === 'edit' && recordId !== undefined && recordId !== null ? { id: recordId } : {}),
        tools,
      });
      signal.addEventListener('abort', withdraw, { once: true });
    };
    register().catch((error: unknown) => {
      if (!signal.aborted) reportProblem(error);
    });

    return () => controller.abort();
  }, [control, resource, mode, recordId, configVersion, authProvider]);

  return (
    <>
      <span ref={anchor} hidden data-ra-webmcp="form-tools" />
      {control ? <UnsavedChangesTracker control={control} /> : null}
    </>
  );
};

/** Reports whether the form has unsaved changes, so the open tool won’t discard them. */
const UnsavedChangesTracker = ({ control }: { control: Control<FieldValues> }): null => {
  const { isDirty } = useFormState({ control });
  const token = useRef(Symbol('form'));
  useEffect(() => {
    const current = token.current;
    setFormDirty(current, isDirty);
    return () => setFormDirty(current, false);
  }, [isDirty]);
  return null;
};

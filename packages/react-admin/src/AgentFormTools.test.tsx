import type { FakeModelContext } from '@ra-webmcp/core/testing';
import { cleanup, waitFor } from '@testing-library/react';
import {
  email,
  Form,
  RecordContextProvider,
  required,
  ResourceContextProvider,
  useInput,
  type InputProps,
  type RaRecord,
  type ResourceDefinitions,
} from 'ra-core';
import { useLayoutEffect, type ReactNode } from 'react';
import {
  useFormContext,
  useFormState,
  type FieldValues,
  type UseFormReturn,
} from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentFormTools } from './AgentFormTools.js';
import { AgentTools } from './AgentTools.js';
import type { AgentToolsConfig } from './config.js';
import { errorText } from './formTools.js';
import {
  createFakeAuthProvider,
  createFakeDataProvider,
  installFakeModelContext,
  removeModelContext,
  renderInAdmin,
  settle,
  type AccessRule,
} from './testUtils.js';

// Stand-ins for react-admin inputs: real useInput, plain DOM like react-admin's (a label with
// " *" for required inputs, `name` and `id` set to the source).
const TextInput = ({
  type = 'text',
  label,
  disabled,
  ...props
}: InputProps & { type?: string; label?: string; disabled?: boolean }) => {
  const { field, id, isRequired } = useInput(props);
  return (
    <div>
      <label htmlFor={id}>
        {label ?? props.source}
        {isRequired ? <span aria-hidden="true">{' *'}</span> : null}
      </label>
      <input
        id={id}
        {...field}
        value={(field.value as string | number | undefined) ?? ''}
        type={type}
        disabled={disabled}
      />
    </div>
  );
};
const BooleanInput = (props: InputProps & { label?: string }) => {
  const { field, id } = useInput(props);
  return (
    <label htmlFor={id}>
      <input
        id={id}
        name={field.name}
        type="checkbox"
        checked={field.value === true}
        onChange={(event) => field.onChange(event.target.checked)}
      />
      {props.label}
    </label>
  );
};
const RadioInput = (props: InputProps & { choices: string[] }) => {
  const { field } = useInput(props);
  return (
    <fieldset>
      <legend>{props.source}</legend>
      {props.choices.map((choice) => (
        <input
          key={choice}
          type="radio"
          name={field.name}
          value={choice}
          checked={field.value === choice}
          onChange={() => field.onChange(choice)}
        />
      ))}
    </fieldset>
  );
};
const ArrayValueInput = (props: InputProps) => {
  useInput(props);
  return null;
};

const customer: RaRecord = {
  id: 7,
  first_name: 'Ada',
  last_name: 'Lovelace',
  email: 'ada@example.com',
  birthday: '1815-12-10',
  nb_orders: 3,
  has_newsletter: false,
  segment: 'regular',
  groups: ['collector'],
  password: 'hunter2',
  notes: 'VIP',
};

const definitions: ResourceDefinitions = {
  customers: { name: 'customers', hasList: true, hasEdit: true, hasCreate: true },
  orders: { name: 'orders', hasList: true },
};

const fillConfig: AgentToolsConfig = {
  resources: { customers: { write: 'fill' }, orders: true },
};

let modelContext: FakeModelContext;
let form: UseFormReturn<FieldValues> | undefined;
let formState: { isDirty: boolean; dirtyFields: Record<string, unknown> } | undefined;

// Subscribes to dirty state the way react-admin's SaveButton does.
const FormProbe = () => {
  const methods = useFormContext();
  const { isDirty, dirtyFields } = useFormState();
  useLayoutEffect(() => {
    form = methods;
    formState = { isDirty, dirtyFields };
  });
  return null;
};

beforeEach(() => {
  modelContext = installFakeModelContext();
  form = undefined;
  formState = undefined;
});

afterEach(() => {
  cleanup();
  removeModelContext();
});

function setup(
  options: {
    config?: AgentToolsConfig | null;
    rule?: AccessRule;
    record?: RaRecord | null;
    withTools?: boolean;
    extraInputs?: ReactNode;
    initialPath?: string;
  } = {},
) {
  const data = createFakeDataProvider({ customers: [customer], orders: [] });
  const auth = createFakeAuthProvider(options.rule);
  const record = options.record === null ? undefined : (options.record ?? customer);
  const onSubmit = vi.fn();
  const view = (
    config: AgentToolsConfig | null | undefined,
    withTools = options.withTools ?? true,
  ) => (
    <>
      {config ? <AgentTools config={config} /> : null}
      <ResourceContextProvider value="customers">
        <RecordContextProvider value={record}>
          <Form record={record} onSubmit={onSubmit}>
            {withTools ? <AgentFormTools /> : null}
            <FormProbe />
            <TextInput source="first_name" label="First name" validate={required()} />
            <TextInput source="last_name" label="Last name" validate={required()} />
            <TextInput source="email" label="Email" type="email" validate={[required(), email()]} />
            <TextInput source="birthday" label="Birthday" type="date" />
            <TextInput source="nb_orders" label="Orders" type="number" />
            <BooleanInput source="has_newsletter" label="Newsletter" />
            <RadioInput source="segment" choices={['regular', 'collector', 'reviewer']} />
            <ArrayValueInput source="groups" />
            <TextInput source="password" label="Password" type="password" />
            <TextInput source="notes" label="Notes" disabled />
            {options.extraInputs}
          </Form>
        </RecordContextProvider>
      </ResourceContextProvider>
    </>
  );
  const config = options.config === undefined ? fillConfig : options.config;
  const harness = renderInAdmin(view(config), {
    dataProvider: data.dataProvider,
    authProvider: auth.authProvider,
    definitions,
    ...(options.initialPath ? { initialPath: options.initialPath } : {}),
  });
  return {
    ...data,
    ...auth,
    ...harness,
    onSubmit,
    rerenderView: (next: AgentToolsConfig | null, withTools?: boolean) =>
      harness.rerenderWith(view(next, withTools)),
  };
}

async function formFillRegistered() {
  await waitFor(() => expect(modelContext.toolNames()).toContain('form_fill'));
}

async function noFormFill() {
  await settle();
  expect(modelContext.toolNames()).not.toContain('form_fill');
}

function valuesSchema() {
  return (
    modelContext.tools.get('form_fill')?.inputSchema as {
      properties: { values: { properties: Record<string, unknown> } };
    }
  ).properties.values.properties;
}

describe('AgentFormTools: registration gating', () => {
  it('registers form_fill for an edit form when the resource has write: fill', async () => {
    const { canAccess } = setup();
    await formFillRegistered();
    expect(canAccess).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'edit', resource: 'customers', record: customer }),
    );
    expect(modelContext.tools.get('form_fill')?.title).toBe('Fill the Customer');
  });

  it('checks create access for a form without a record id', async () => {
    const { canAccess } = setup({ record: null });
    await formFillRegistered();
    expect(canAccess).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'create', resource: 'customers' }),
    );
    expect(modelContext.tools.get('form_fill')?.title).toBe('Fill a new Customer');
  });

  it('registers nothing when the resource has no write setting (read-only)', async () => {
    setup({ config: { resources: { customers: true, orders: true } } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_search'));
    await noFormFill();
  });

  it('registers nothing when the resource is not in the allowlist', async () => {
    setup({ config: { resources: { orders: true } } });
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_search'));
    await noFormFill();
  });

  it('registers nothing without an AgentTools config', async () => {
    setup({ config: null });
    await waitFor(() => expect(form).toBeDefined());
    await noFormFill();
  });

  it('registers nothing when the user may not edit the record', async () => {
    const { canAccess } = setup({ rule: ({ action }) => action !== 'edit' });
    await waitFor(() =>
      expect(canAccess).toHaveBeenCalledWith(expect.objectContaining({ action: 'edit' })),
    );
    await noFormFill();
  });

  it('marks form_fill as neither read-only nor consequential', async () => {
    setup();
    await formFillRegistered();
    const annotations = modelContext.tools.get('form_fill')?.annotations;
    expect(annotations?.readOnlyHint).toBeUndefined();
    expect(annotations?.consequentialHint).toBeUndefined();
    expect(annotations?.untrustedContentHint).toBe(true);
    expect(modelContext.tools.get('form_fill')?.exposedTo).toBeUndefined();
  });
});

describe('AgentFormTools: input schema', () => {
  it('describes the mounted inputs from labels, input types, choices and values', async () => {
    setup();
    await formFillRegistered();
    expect(valuesSchema()).toEqual({
      first_name: { type: 'string', description: 'First name, required' },
      last_name: { type: 'string', description: 'Last name, required' },
      email: { type: 'string', format: 'email', description: 'Email, required' },
      birthday: {
        type: 'string',
        pattern: '^\\d{4}-\\d{2}-\\d{2}$',
        description: 'Birthday, date as YYYY-MM-DD',
      },
      nb_orders: { type: 'number', description: 'Orders' },
      has_newsletter: { type: 'boolean', description: 'Newsletter' },
      segment: { enum: ['regular', 'collector', 'reviewer'], description: 'segment' },
      groups: { type: 'array', items: { type: 'string' } },
    });
  });

  it('never offers sensitive or disabled inputs', async () => {
    setup();
    await formFillRegistered();
    expect(valuesSchema()).not.toHaveProperty('password');
    expect(valuesSchema()).not.toHaveProperty('notes');
    expect(modelContext.tools.get('form_fill')?.description).not.toContain('password');
  });

  it('limits inputs to the config fields', async () => {
    setup({
      config: { resources: { customers: { write: 'fill', fields: ['first_name', 'email'] } } },
    });
    await formFillRegistered();
    expect(Object.keys(valuesSchema())).toEqual(['first_name', 'email']);
  });
});

describe('AgentFormTools: filling the form', () => {
  it('fills inputs on screen, validates them and never saves', async () => {
    const { container, onSubmit } = setup();
    await formFillRegistered();
    const result = (await modelContext.call('form_fill', {
      values: {
        first_name: 'Grace',
        nb_orders: 5,
        has_newsletter: true,
        segment: 'collector',
        birthday: '1906-12-09',
      },
    })) as Record<string, unknown>;
    expect(result).toMatchObject({
      filled: ['first_name', 'nb_orders', 'has_newsletter', 'segment', 'birthday'],
      missingRequired: [],
      saved: false,
      values: {
        first_name: 'Grace',
        nb_orders: 5,
        has_newsletter: true,
        segment: 'collector',
        birthday: '1906-12-09',
      },
    });
    expect(result).not.toHaveProperty('errors');
    expect(form?.getValues('first_name')).toBe('Grace');
    await waitFor(() =>
      expect(formState).toMatchObject({ isDirty: true, dirtyFields: { first_name: true } }),
    );
    expect(container.querySelector<HTMLInputElement>('input[name="first_name"]')?.value).toBe(
      'Grace',
    );
    expect(container.querySelector<HTMLInputElement>('input[name="has_newsletter"]')?.checked).toBe(
      true,
    );
    expect(container.querySelector<HTMLInputElement>('input[value="collector"]')?.checked).toBe(
      true,
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('lists filled inputs the user cannot see, such as those on another tab', async () => {
    setup({
      extraInputs: (
        // How react-admin's FormTab hides an inactive tab.
        <div style={{ display: 'none' }} aria-hidden="true">
          <TextInput source="company" label="Company" />
        </div>
      ),
    });
    await formFillRegistered();
    expect(modelContext.tools.get('form_fill')?.description).toContain('notVisible');
    const result = (await modelContext.call('form_fill', {
      values: { first_name: 'Grace', company: 'Navy' },
    })) as Record<string, unknown>;
    expect(result).toMatchObject({ filled: ['first_name', 'company'], notVisible: ['company'] });
    expect(form?.getValues('company')).toBe('Navy');
  });

  it('leaves notVisible out when every filled input is visible', async () => {
    setup();
    await formFillRegistered();
    const result = await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    expect(result).not.toHaveProperty('notVisible');
  });

  it('reports validation errors and required inputs left empty', async () => {
    setup();
    await formFillRegistered();
    const result = (await modelContext.call('form_fill', {
      values: { email: 'not-an-email', last_name: '' },
    })) as { errors: Record<string, string>; missingRequired: string[] };
    expect(Object.keys(result.errors)).toEqual(['email', 'last_name']);
    for (const message of Object.values(result.errors)) {
      expect(message).not.toContain('@@react-admin@@');
      expect(message.length).toBeGreaterThan(0);
    }
    expect(result.missingRequired).toEqual(['last_name']);
  });

  it('reads the form with empty values, changing nothing', async () => {
    setup();
    await formFillRegistered();
    const result = (await modelContext.call('form_fill', { values: {} })) as Record<
      string,
      unknown
    >;
    expect(result).toMatchObject({
      filled: [],
      values: { first_name: 'Ada', email: 'ada@example.com' },
    });
    expect(result.values).not.toHaveProperty('password');
    expect(formState?.isDirty).toBe(false);
  });

  it('refuses inputs it does not offer, such as a password', async () => {
    setup();
    await formFillRegistered();
    await expect(
      modelContext.call('form_fill', { values: { password: 'x' } }),
    ).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    await expect(
      modelContext.call('form_fill', { values: { nb_orders: 'five' } }),
    ).resolves.toMatchObject({
      error: { code: 'invalid_input' },
    });
    expect(form?.getValues('password')).toBe('hunter2');
  });
});

describe('AgentFormTools: permission denial', () => {
  it('refuses to fill once the user loses edit access', async () => {
    const { setRule } = setup();
    await formFillRegistered();
    setRule(({ action }) => action !== 'edit');
    await expect(
      modelContext.call('form_fill', { values: { first_name: 'Eve' } }),
    ).resolves.toMatchObject({
      error: { code: 'forbidden' },
    });
    expect(form?.getValues('first_name')).toBe('Ada');
  });
});

describe('AgentFormTools: output caps', () => {
  it('drops the values when they would exceed maxBytes', async () => {
    setup({ config: { resources: { customers: { write: 'fill' } }, maxBytes: 200 } });
    await formFillRegistered();
    const result = (await modelContext.call('form_fill', {
      values: { first_name: 'x'.repeat(300) },
    })) as Record<string, unknown>;
    expect(result).toMatchObject({ filled: ['first_name'], saved: false, truncated: 'maxBytes' });
    expect(result).not.toHaveProperty('values');
    expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(200);
  });
});

describe('AgentFormTools: lifecycle', () => {
  it('unregisters form_fill on unmount', async () => {
    const { rerenderView } = setup();
    await formFillRegistered();
    rerenderView(fillConfig, false);
    await waitFor(() => expect(modelContext.toolNames()).not.toContain('form_fill'));
  });

  it('drops form_fill when the config no longer allows writes', async () => {
    const { rerenderView } = setup();
    await formFillRegistered();
    rerenderView({ resources: { customers: true, orders: true } });
    await waitFor(() => expect(modelContext.toolNames()).not.toContain('form_fill'));
  });
});

describe('AgentFormTools: unsaved changes', () => {
  it('makes the open tool refuse while the form has unsaved changes', async () => {
    setup();
    await formFillRegistered();
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_open'));
    await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    await waitFor(() => expect(formState?.isDirty).toBe(true));
    const refused = (await modelContext.call('records_open', {
      resource: 'orders',
      page: 'list',
    })) as {
      error?: { code: string; message: string };
    };
    expect(refused.error?.code).toBe('unsaved_changes');
    expect(refused.error?.message).toMatch(/save or discard/);

    form?.reset(form.getValues()); // the user saved: the values are the new baseline
    await waitFor(() => expect(formState?.isDirty).toBe(false));
    await expect(
      modelContext.call('records_open', { resource: 'orders', page: 'list' }),
    ).resolves.toMatchObject({
      opened: 'list',
    });
  });

  it('forgets the form’s unsaved changes when the form tools unmount', async () => {
    const { rerenderView } = setup();
    await formFillRegistered();
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_open'));
    await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    await waitFor(() => expect(formState?.isDirty).toBe(true));
    rerenderView(fillConfig, false);
    await noFormFill();
    await expect(
      modelContext.call('records_open', { resource: 'orders', page: 'list' }),
    ).resolves.toMatchObject({
      opened: 'list',
    });
  });

  it('reports the page already on screen instead of refusing, and keeps the changes', async () => {
    setup({ initialPath: '/customers/7' });
    await formFillRegistered();
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_open'));
    await modelContext.call('form_fill', { values: { first_name: 'Grace' } });
    await waitFor(() => expect(formState?.isDirty).toBe(true));
    await expect(
      modelContext.call('records_open', { resource: 'customers', page: 'edit', id: 7 }),
    ).resolves.toEqual({ opened: 'edit', path: '/customers/7', alreadyOpen: true });
    expect(form?.getValues('first_name')).toBe('Grace');
  });

  it('says so in the open tool’s description', async () => {
    setup();
    await waitFor(() => expect(modelContext.toolNames()).toContain('records_open'));
    expect(modelContext.tools.get('records_open')?.description).toMatch(/unsaved changes/);
  });
});

describe('errorText', () => {
  const translate = (message: string, options?: Record<string, unknown>) =>
    `${message}${options && 'min' in options ? `(${String(options.min)})` : ''}`;

  it('decodes react-admin input errors and form-level errors', () => {
    expect(errorText({ message: '@@react-admin@@"ra.validation.required"' }, translate)).toBe(
      'ra.validation.required',
    );
    expect(
      errorText(
        { message: '@@react-admin@@{"message":"ra.validation.minLength","args":{"min":3}}' },
        translate,
      ),
    ).toBe('ra.validation.minLength(3)');
    expect(
      errorText({ message: { message: 'ra.validation.required' }, type: 'manual' }, translate),
    ).toBe('ra.validation.required');
    expect(errorText({ message: 'Too short' }, translate)).toBe('Too short');
    expect(errorText({ type: 'validate' }, translate)).toBe('invalid (validate)');
    expect(errorText(undefined, translate)).toBeUndefined();
  });
});

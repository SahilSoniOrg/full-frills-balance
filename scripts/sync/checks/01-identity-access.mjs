import assert from 'node:assert/strict';

export async function runIdentityAccessChecks(ctx) {
  // API-01: unauthenticated enrollment must fail.
  const unauthEnroll = await ctx.rpc(null, 'enroll_device', {
    p_installation_key: ctx.randomUUID(),
    p_platform: 'web',
  });
  assert.ok(
    unauthEnroll.status === 401 || unauthEnroll.status === 403,
    `Unauthenticated enroll_device must fail, got ${unauthEnroll.status}: ${JSON.stringify(unauthEnroll.value)}`,
  );

  const owner = await ctx.signUp();
  const other = await ctx.signUp();

  // API-03: invalid installation keys and unsupported platforms must be rejected without creating devices.
  for (const invalidInput of [
    { p_installation_key: '', p_platform: 'web' },
    { p_installation_key: 'k'.repeat(256), p_platform: 'web' },
    { p_installation_key: ctx.randomUUID(), p_platform: 'windows' },
    { p_installation_key: ctx.randomUUID(), p_platform: '' },
  ]) {
    const rejected = await ctx.rpc(owner.session, 'enroll_device', invalidInput);
    assert.ok(
      rejected.status >= 400,
      `enroll_device must reject invalid input ${JSON.stringify(invalidInput)}, got ${rejected.status}`,
    );
  }
  const { data: ownerDevicesBefore, error: devicesBeforeError } = await ctx.admin
    .from('devices')
    .select('id')
    .eq('user_id', owner.authUser.id);
  assert.ifError(devicesBeforeError);
  assert.deepEqual(ownerDevicesBefore, [], 'Invalid enroll_device calls must not create Device rows.');

  // API-07: unenrolled device must be rejected by list_cloud_workplaces.
  const unenrolledList = await ctx.rpc(owner.session, 'list_cloud_workplaces', {
    p_origin_device_id: ctx.randomUUID(),
  });
  assert.ok(unenrolledList.status >= 400, 'Unenrolled device must be rejected.');
  assert.match(JSON.stringify(unenrolledList.value), /DEVICE_NOT_ENROLLED/);

  // API-01 & API-02: valid enrollment, idempotent retry, second device, and second user.
  const ownerDevice = await ctx.enroll(owner, ctx.randomUUID());
  const retry = await ctx.enroll(owner, ownerDevice.installationKey);
  const secondDevice = await ctx.enroll(owner, ctx.randomUUID());
  const otherDevice = await ctx.enroll(other, ownerDevice.installationKey);

  assert.equal(owner.userId, owner.authUser.id);
  assert.equal(retry.deviceId, ownerDevice.deviceId);
  assert.notEqual(ownerDevice.deviceId, secondDevice.deviceId);
  assert.notEqual(otherDevice.deviceId, ownerDevice.deviceId);
  assert.equal(otherDevice.userId, other.userId);
  assert.equal(other.userId, other.authUser.id);

  const workplaceId = ctx.randomUUID();
  const publish = await ctx.publish(owner, ownerDevice, {
    workplaceId,
    records: [
      {
        recordKey: `workplace:${workplaceId}`,
        payload: {
          name: 'Identity checks',
          icon: 'briefcase',
          defaultCurrencyCode: 'INR',
        },
      },
    ],
  });

  assert.equal(publish.finalized.ownerUserId, owner.userId);
  assert.equal(publish.finalized.publishedByDeviceId, ownerDevice.deviceId);
  assert.equal(publish.finalized.currentCheckpoint, 1);

  const list = await ctx.rpc(
    owner.session,
    'list_cloud_workplaces',
    { p_origin_device_id: ownerDevice.deviceId },
    ownerDevice.deviceId,
  );
  assert.equal(list.status, 200, JSON.stringify(list.value));
  assert.deepEqual(list.value.workplaces[0], {
    workplaceId,
    name: 'Identity checks',
    icon: 'briefcase',
    defaultCurrencyCode: 'INR',
    updatedAt: publish.finalized.serverAcceptedAt,
    lifecycleStatus: 'active',
    deletionExpiresAt: null,
    canRestore: false,
  });

  for (const resource of ['devices', 'workplaces', 'workplace_memberships']) {
    const response = await ctx.table(
      owner.session,
      `${resource}?select=*`,
      'GET',
      undefined,
      ownerDevice.deviceId,
    );
    assert.ok(
      response.status === 401 || response.status === 403,
      `REST GET on ${resource} must be denied, got ${response.status}: ${JSON.stringify(response.value)}`,
    );
  }

  const otherList = await ctx.rpc(
    other.session,
    'list_cloud_workplaces',
    { p_origin_device_id: otherDevice.deviceId },
    otherDevice.deviceId,
  );
  assert.equal(otherList.status, 200);
  assert.deepEqual(otherList.value.workplaces, []);
  return { owner, ownerDevice, secondDevice, other, otherDevice, workplaceId, publish };
}

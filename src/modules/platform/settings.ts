import { revalidateTag, unstable_cache } from 'next/cache';
import { prisma } from './prisma';

const SETTINGS_TAG = 'app-settings';

const fetchSettingUncached = async (key: string): Promise<string | null> => {
  const row = await prisma.appSetting.findUnique({
    where: { key },
    select: { value: true },
  });
  return row?.value ?? null;
};

export const getSetting = unstable_cache(fetchSettingUncached, [SETTINGS_TAG], {
  tags: [SETTINGS_TAG],
  revalidate: 300,
});

export async function setSetting(key: string, value: string): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
  revalidateTag(SETTINGS_TAG, 'max');
}

/** R2 对象操作小工具；错误向上抛出，由调用方决定回滚数据库元数据。 */

/** 删除单个 key；对象不存在时视为成功（与 Vaultwarden 行为一致）。 */
export async function deleteR2Object(bucket: R2Bucket, key: string): Promise<void> {
  try {
    await bucket.delete(key);
  } catch (error) {
    // R2 删除通常不会因 NotFound 报错；这里只吞掉明确的对象不存在错误。
    if (error instanceof Error && /not.?found/iu.test(error.message)) {
      return;
    }
    throw error;
  }
}

/** 批量删除 key；空数组直接返回。 */
export async function deleteR2Objects(bucket: R2Bucket, keys: string[]): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  for (let index = 0; index < keys.length; index += 1000) {
    await bucket.delete(keys.slice(index, index + 1000));
  }
}

/** 删除某个前缀下的全部对象；用于删除 Send 时清理其文件目录。 */
export async function deleteR2Prefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix, cursor, limit: 1000 });
    await deleteR2Objects(
      bucket,
      listed.objects.map((object) => object.key)
    );
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

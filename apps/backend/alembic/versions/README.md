# Alembic versions

本目录保存身份、审计、资产、系统设置及博客业务的 Alembic 迁移。新增变更从唯一 head 追加 revision，保留已共享的历史文件。使用 `uv run alembic heads` 查看源码迁移头，目标库实际版本由授权核对的 `alembic current` 确认。

迁移前检查目标数据库、备份和回滚边界。涉及文章与生图操作记录的降级不得自动删除数据。启用顺序见[博客后台启用与写作](../../../../docs/operations/blog-writing.md)。

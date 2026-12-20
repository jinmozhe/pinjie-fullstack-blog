import { UploadOutlined } from "@ant-design/icons";
import type { AssetRead } from "@pinjie/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button, Form, Input, InputNumber, Modal, Pagination, Radio, Space, Switch, Upload, message } from "antd";
import { useRef, useState } from "react";
import { QueryState } from "@/components/PageFrame";
import { adminApi } from "@/lib/api/admin";
import { errorMessage } from "@/lib/api/http";

interface Picture {
  alt: string;
  width?: number;
  height?: number;
  align: "left" | "center" | "right";
  rounded: boolean;
}

function imageTag(asset: AssetRead, values: Picture) {
  const image = document.createElement("img");
  image.setAttribute("src", asset.url);
  image.alt = values.alt ?? "";
  image.style.display = "block";
  image.style.maxWidth = "100%";
  image.style.height = values.height ? `${values.height}px` : "auto";
  if (values.width) image.style.width = `${values.width}px`;
  if (values.rounded) image.style.borderRadius = "10px";
  image.style.margin = { left: "0 auto 0 0", center: "0 auto", right: "0 0 0 auto" }[values.align];
  return image.outerHTML;
}

export function PageImageModal({ canBrowse, close, insert }: {
  canBrowse: boolean;
  close: () => void;
  insert: (html: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [asset, setAsset] = useState<AssetRead>();
  const [form] = Form.useForm<Picture>();
  const lock = useRef(false);
  const library = useQuery({
    queryKey: ["assets", "page-images", page, search],
    queryFn: () => adminApi.assets({ page, search, scene: "article", uploaderType: "admin" }),
    enabled: canBrowse && !asset,
  });
  const upload = useMutation({
    mutationFn: (file: globalThis.File) => adminApi.uploadAsset(file, "article"),
    onSuccess: setAsset,
    onError: (error) => message.error(errorMessage(error)),
    onSettled: () => { lock.current = false; },
  });
  return <Modal open title="插入图片" width={680} onCancel={close} closable={!upload.isPending}
    keyboard={!upload.isPending} maskClosable={!upload.isPending} cancelButtonProps={{ disabled: upload.isPending }}
    okText="插入到光标位置" okButtonProps={{ disabled: !asset }} onOk={() => form.submit()}>
    {asset ? <Form form={form} layout="vertical" initialValues={{ align: "center", rounded: false, alt: "" }}
      onFinish={(values) => insert(imageTag(asset, values))}>
      <Space><img src={asset.url} alt="" width={96} /><Button type="link" onClick={() => setAsset(undefined)}>重新选择</Button></Space>
      <Form.Item name="alt" label="图片说明" extra="装饰图片可留空"><Input maxLength={300} /></Form.Item>
      <Space wrap>
        <Form.Item name="width" label="宽度（px）"><InputNumber precision={0} min={1} max={8192} placeholder="自动" /></Form.Item>
        <Form.Item name="height" label="高度（px）"><InputNumber precision={0} min={1} max={8192} placeholder="自动" /></Form.Item>
        <Form.Item name="align" label="对齐方式"><Radio.Group options={[{ label: "左", value: "left" }, { label: "中", value: "center" }, { label: "右", value: "right" }]} /></Form.Item>
        <Form.Item name="rounded" label="圆角" valuePropName="checked"><Switch /></Form.Item>
      </Space>
    </Form> : <>
      <Space wrap>
        <Upload accept="image/jpeg,image/png,image/webp,image/gif" showUploadList={false} disabled={upload.isPending}
          beforeUpload={(file) => {
            if (!lock.current) { lock.current = true; upload.mutate(file); }
            return false;
          }}>
          <Button loading={upload.isPending} icon={<UploadOutlined />}>上传图片</Button>
        </Upload>
        {canBrowse && <Input.Search allowClear placeholder="搜索已有图片" onSearch={(text) => { setPage(1); setSearch(text.trim()); }} />}
      </Space>
      {canBrowse && <>
        <QueryState loading={library.isLoading} error={library.isError ? errorMessage(library.error) : undefined}
          onRetry={() => void library.refetch()} empty={library.data?.items.length === 0} />
        <div className="page-picture-grid">
          {library.data?.items.map((item) => <button key={item.id} type="button" disabled={upload.isPending}
            title={item.original_name} onClick={() => setAsset(item)}><img loading="lazy" src={item.thumb_url ?? item.url} alt={item.original_name} /></button>)}
        </div>
        <Pagination current={page} total={library.data?.total} pageSize={20} hideOnSinglePage showSizeChanger={false} onChange={setPage} />
      </>}
    </>}
  </Modal>;
}

export type BrandMarkProps = {
  size?: number;
  label?: string;
  className?: string;
};

export function BrandMark({ size = 24, label, className }: BrandMarkProps) {
  return (
    <img
      src="/icons/intentloom.png"
      width={size}
      height={size}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      className={className}
      style={{ borderRadius: size / 5 }}
      draggable={false}
    />
  );
}

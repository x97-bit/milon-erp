import { motion, useInView } from "framer-motion";
import { useRef } from "react";
import { cn } from "@/lib/utils";

type FadeUpBlurProps = {
  children: React.ReactNode;
  className?: string;
  delay?: number;
};

export const FadeUpBlur: React.FC<FadeUpBlurProps> = ({
  children,
  className = "",
  delay = 0,
}) => {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true });

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 12, filter: "blur(4px)" }}
      animate={isInView ? { opacity: 1, y: 0, filter: "blur(0px)" } : {}}
      transition={{ duration: 0.35, delay: delay * 0.6, ease: "easeOut" }}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
};

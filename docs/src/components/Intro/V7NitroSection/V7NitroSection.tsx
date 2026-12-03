import React from 'react';
import styles from './V7NitroSection.module.css';

export function V7NitroSection() {
  return (
    <div className={styles.container}>
      <p className={styles.text}>
        v7 was built on Nitro Modules, which delivers a strong boost in
        performance and stability.
      </p>
      <p className={styles.text}>
        Nitro is built for React Native's New Architecture, which makes it
        faster to deliver new features.
      </p>
      <blockquote className={styles.quote}>
        Nitro lets us build on the New Architecture with minimal effort
      </blockquote>
    </div>
  );
}

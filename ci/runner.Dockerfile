# hub-builder：workbuddy-account-hub 的自建 CI runner 镜像
#
# 用途：部署在 10.194.8.27（Ubuntu 22.04 / 32C / 62G）作为 GitHub Actions self-hosted runner，
#       承担 Linux 构建；未来扩 Android / 鸿蒙。
#
# 构建：
#   docker build -f ci/runner.Dockerfile -t hub-builder:latest .
#
# 起容器（首次需 RUNNER_TOKEN，从 GitHub 取 registration-token）：
#   docker run -d --name gha-hub --restart unless-stopped \
#     -e REPO_URL=https://github.com/xmgzxmgz/workbuddy-account-hub \
#     -e RUNNER_TOKEN=<token> -e RUNNER_NAME=hub-builder \
#     -e 'RUNNER_LABELS=self-hosted,linux,x64,hub' -e RUNNER_ALLOW_RUNASROOT=1 \
#     -v /data/gha-hub/runner:/runner -v /data/gha-hub/work:/runner/_work \
#     hub-builder:latest
#
# 为什么不挂 docker.sock：构建不需要 DinD，挂载会给容器 root 等效权限。
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive \
    TZ=Asia/Shanghai \
    LANG=C.UTF-8 \
    RUNNER_TOOL_CACHE=/opt/hostedtoolcache \
    CARGO_HOME=/opt/cargo \
    RUSTUP_HOME=/opt/rustup \
    PATH=/opt/cargo/bin:/usr/local/bin:/usr/bin:/bin

# runner 运行时依赖 + 构建基础工具
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl wget git jq unzip zip xz-utils rsync sudo \
        openssh-client libicu70 libssl3 libkrb5-3 zlib1g liblttng-ust1 libnuma1 \
        build-essential python3 python-is-python3 pkg-config file \
        iproute2 netcat-openbsd tzdata \
    && rm -rf /var/lib/apt/lists/*

# Tauri 2 (Linux) 构建依赖
RUN apt-get update && apt-get install -y --no-install-recommends \
        libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev \
        librsvg2-dev patchelf libssl-dev libxdo-dev libsoup-3.0-dev \
    && rm -rf /var/lib/apt/lists/*

# 该机房到 github.com:443 的 HTTPS 不稳，SSH 走 443 更可靠（同现有 gha-runner 的做法）
RUN mkdir -p /root/.ssh && \
    printf 'Host github.com\n  HostName ssh.github.com\n  Port 443\n  User git\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n' > /root/.ssh/config && \
    chmod 600 /root/.ssh/config

# Node 20
RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

# Rust stable（minimal profile，够编译 Tauri）
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --profile minimal --default-toolchain stable

# runner 本体由宿主机解压挂载到 /runner（与现有 gha-runner 一致，避免镜像内改 runner 版本）
WORKDIR /runner
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
ENTRYPOINT ["/entrypoint.sh"]

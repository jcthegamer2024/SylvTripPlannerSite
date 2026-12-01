const { merge } = require('webpack-merge');
const common = require('./webpack.common.js');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');

const localFirebaseConfig = resolve(__dirname, 'firebase-config.local.json');

module.exports = merge(common, {
  mode: 'development',
  devtool: 'inline-source-map',
  resolve: {
    alias: existsSync(localFirebaseConfig) ? { '../firebase-config.json$': localFirebaseConfig } : {},
  },
  devServer: {
    liveReload: true,
    hot: true,
    open: true,
    static: ['./'],
  },
});

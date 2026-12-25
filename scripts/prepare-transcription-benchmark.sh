#!/bin/sh
# Download public model artifacts once; inference runs without remote access.
set -eu
root=.benchmark-data/models/Xenova
mkdir -p "$root" .benchmark-data/onnx
cp -R public/models/Xenova/whisper-tiny.en "$root/"
cp public/onnx/* .benchmark-data/onnx/
for model in whisper-base.en whisper-small.en; do
  mkdir -p "$root/$model/onnx"
  for file in config.json generation_config.json preprocessor_config.json tokenizer.json tokenizer_config.json special_tokens_map.json onnx/encoder_model_quantized.onnx onnx/decoder_model_merged_quantized.onnx; do
    curl -fsSL --retry 2 "https://huggingface.co/Xenova/$model/resolve/main/$file" -o "$root/$model/$file"
  done
done
